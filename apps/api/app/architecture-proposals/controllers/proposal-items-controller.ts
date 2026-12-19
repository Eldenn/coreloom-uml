import type { HttpContext } from '@adonisjs/core/http'
import {
  PROPOSAL_ITEM_NOT_FOUND,
  PROPOSALS_NOT_FOUND,
  ProposalErrorCode,
  ProposalItemFailure,
} from '#app/architecture-proposals/constants/proposal'
import type ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import {
  serializeProposal,
  serializeProposalItem,
} from '#app/architecture-proposals/serializers/architecture-proposal-serializer'
import {
  findOwnedItem,
  loadProposal,
  proposalsEnabled,
} from '#app/architecture-proposals/services/owned-proposal'
import {
  acceptItem,
  editItem,
  proposeAgain,
  rejectItem,
} from '#app/architecture-proposals/services/proposal-reviews'
import { editProposalItemInput } from '#app/architecture-proposals/validators/architecture-proposals-input'
import type { ProposalReviewOutput } from '#app/architecture-proposals/validators/architecture-proposals-output'

const NOT_PENDING = {
  message: 'This operation is no longer pending.',
  code: ProposalErrorCode.NotPending,
} as const

/** The operation and its proposal as they are now, read after the gesture committed. */
async function reviewed(item: ArchitectureProposalItem): Promise<ProposalReviewOutput> {
  const proposal = await loadProposal(item.architectureProposalId)
  const fresh = proposal.items.find((candidate) => candidate.id === item.id) ?? item
  return { item: serializeProposalItem(fresh), proposal: serializeProposal(proposal) }
}

/**
 * The owner's review of one operation of a proposal: accept, refuse (with what depends on it),
 * edit its free texts, propose again a refused one. Session only (an API token gets 401,
 * whatever its abilities), behind `architecture-agents` and `architecture-model` (404 while
 * either is off), the operation's project the caller's (404 otherwise).
 */
export default class ProposalItemsController {
  /**
   * `POST /proposal-items/:id/accept`. 409 `not_pending`, `depends_on` (with the positions of the
   * operations to accept first) or `stale` (its target changed since the sending: nothing
   * written); a failure stores it `failed` and answers 422 (`invalid`) or 409 (`not_found`,
   * `conflict`) with why.
   */
  async accept({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await proposalsEnabled(user))) return response.notFound(PROPOSALS_NOT_FOUND)
    const owned = await findOwnedItem(params.id, user)
    if (!owned) return response.notFound(PROPOSAL_ITEM_NOT_FOUND)

    const result = await acceptItem(owned.project, owned.item.id)
    switch (result.outcome) {
      case 'not_found':
        return response.notFound(PROPOSAL_ITEM_NOT_FOUND)
      case 'not_pending':
        return response.conflict({ error: NOT_PENDING, ...(await reviewed(result.item)) })
      case 'depends_on':
        return response.conflict({
          error: {
            message: `Accept first the operations it needs: ${result.positions
              .map((position) => `changes[${position}]`)
              .join(', ')}.`,
            code: ProposalErrorCode.DependsOn,
            positions: result.positions,
          },
          ...(await reviewed(result.item)),
        })
      case 'stale':
        return response.conflict({
          error: {
            message:
              'What this operation changes was edited since it was sent: nothing was written.',
            code: ProposalErrorCode.Stale,
          },
          ...(await reviewed(result.item)),
        })
      case 'failed': {
        const error = {
          message: 'This operation cannot be applied: nothing was written.',
          code: ProposalErrorCode.Failed,
          failure: result.item.failure,
          problems: result.item.problems ?? [],
        }
        const body = { error, ...(await reviewed(result.item)) }
        return result.item.failure === ProposalItemFailure.Invalid
          ? response.unprocessableEntity(body)
          : response.conflict(body)
      }
      case 'accepted':
        return response.ok(await reviewed(result.item))
    }
  }

  /** `POST /proposal-items/:id/reject`: refuses it and the pending operations that need it. */
  async reject({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await proposalsEnabled(user))) return response.notFound(PROPOSALS_NOT_FOUND)
    const owned = await findOwnedItem(params.id, user)
    if (!owned) return response.notFound(PROPOSAL_ITEM_NOT_FOUND)

    const result = await rejectItem(owned.project, owned.item.id)
    if (result.outcome === 'not_found') return response.notFound(PROPOSAL_ITEM_NOT_FOUND)
    if (result.outcome === 'not_pending') {
      return response.conflict({ error: NOT_PENDING, ...(await reviewed(result.item)) })
    }
    return response.ok({ ...(await reviewed(result.item)), cascaded: result.cascaded })
  }

  /**
   * `PATCH /proposal-items/:id`: the free texts of a pending operation (an element's label,
   * description and technology; a relation's technology). 422 `nothing_to_edit` for any other
   * field, `invalid_edit` for a text the model refuses or that looks like a secret.
   */
  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await proposalsEnabled(user))) return response.notFound(PROPOSALS_NOT_FOUND)
    const edit = await request.validateUsing(editProposalItemInput)
    const owned = await findOwnedItem(params.id, user)
    if (!owned) return response.notFound(PROPOSAL_ITEM_NOT_FOUND)

    const result = await editItem(owned.project, owned.item.id, edit)
    switch (result.outcome) {
      case 'not_found':
        return response.notFound(PROPOSAL_ITEM_NOT_FOUND)
      case 'not_pending':
        return response.conflict({ error: NOT_PENDING, ...(await reviewed(result.item)) })
      case 'nothing_to_edit':
        return response.unprocessableEntity({
          error: {
            message: `This operation's editable texts are: ${result.fields.join(', ') || 'none'}.`,
            code: ProposalErrorCode.NothingToEdit,
            fields: result.fields,
          },
        })
      case 'invalid':
        return response.unprocessableEntity({
          error: {
            message: 'These texts cannot be kept.',
            code: ProposalErrorCode.InvalidEdit,
            problems: result.problems,
          },
        })
      case 'edited':
        return response.ok(await reviewed(result.item))
      // Only the drafts ask `onlyUnedited`: never here.
      case 'kept':
        return response.ok(await reviewed(owned.item))
    }
  }

  /**
   * `POST /proposal-items/:id/propose-again`: lifts the owner's refusal of the same operation in
   * the project, so a source may send it again; this one stays refused in the history.
   */
  async proposeAgain({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await proposalsEnabled(user))) return response.notFound(PROPOSALS_NOT_FOUND)
    const owned = await findOwnedItem(params.id, user)
    if (!owned) return response.notFound(PROPOSAL_ITEM_NOT_FOUND)

    const result = await proposeAgain(owned.project, owned.item.id)
    if (result.outcome === 'not_found') return response.notFound(PROPOSAL_ITEM_NOT_FOUND)
    if (result.outcome === 'not_rejected') {
      return response.conflict({
        error: {
          message: 'Only a refused operation can be proposed again.',
          code: ProposalErrorCode.NotRejected,
        },
      })
    }
    return response.ok(await reviewed(result.item))
  }
}
