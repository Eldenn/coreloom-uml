import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { draftProposalTexts, LlmCallError } from '@coreloom-uml/llm'
import {
  PROPOSAL_NOT_FOUND,
  PROPOSALS_NOT_FOUND,
  ProposalErrorCode,
  ProposalItemStatus,
  ProposalOrigin,
  ProposalStatus,
} from '#app/architecture-proposals/constants/proposal'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import { serializeProposal } from '#app/architecture-proposals/serializers/architecture-proposal-serializer'
import {
  findOwnedProposal,
  loadProposal,
  proposalsEnabled,
  proposalsQuery,
} from '#app/architecture-proposals/services/owned-proposal'
import { draftableItems, draftSource } from '#app/architecture-proposals/services/proposal-drafts'
import { editItem, rejectRest } from '#app/architecture-proposals/services/proposal-reviews'
import {
  draftProposalTextsInput,
  listProposalsInput,
} from '#app/architecture-proposals/validators/architecture-proposals-input'
import type {
  ProposalDraftsOutput,
  ProposalsCountOutput,
} from '#app/architecture-proposals/validators/architecture-proposals-output'
import CodeMap from '#app/code-maps/models/code-map'
import { readCodeMapFile } from '#app/code-maps/services/code-map-storage'
import { waitingProposals } from '#app/decisions/services/agent-proposals'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import { llmFailure, userLanguageModel } from '#app/llm/services/language-models'
import { SUBSCRIPTION_NOT_FOUND } from '#app/llm-connections/constants/llm-connections'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import { paginate } from '#app/shared/pagination/paginate'

/**
 * A project's proposals of changes to its architecture model, reviewed by the owner. Session
 * only, owner-scoped, behind `architecture-agents` and `architecture-model` (404 while either is
 * off). The review of one operation is `ProposalItemsController`'s.
 */
export default class ArchitectureProposalsController {
  /** `GET /projects/:id/proposals`, newest first, each with its operations. */
  async index({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await proposalsEnabled(user))) return response.notFound(PROPOSALS_NOT_FOUND)
    const { status, origin, page, perPage } = await request.validateUsing(listProposalsInput)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const query = proposalsQuery().where('projectId', project.id).orderBy('id', 'desc')
    if (status) query.where('status', status)
    if (origin) query.where('origin', origin)
    return response.ok(await paginate(query, { page, perPage }, (row) => serializeProposal(row)))
  }

  /**
   * `GET /projects/:id/proposals/count`: what waits for the owner, for the header counter; the
   * coding agents' decisions only while `design-records` is on.
   */
  async count({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await proposalsEnabled(user))) return response.notFound(PROPOSALS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const [proposals] = await ArchitectureProposal.query()
      .where('projectId', project.id)
      .where('status', ProposalStatus.Pending)
      .count('* as total')
    const [operations] = await ArchitectureProposalItem.query()
      .where('projectId', project.id)
      .where('status', ProposalItemStatus.Pending)
      .count('* as total')
    const decisions = (await isFeatureEnabled(FeatureFlagKey.DesignRecords, user))
      ? await waitingProposals(project.id)
      : 0
    const counted: ProposalsCountOutput = {
      proposals: Number(proposals.$extras.total),
      operations: Number(operations.$extras.total),
      decisions,
    }
    return response.ok(counted)
  }

  /** `GET /proposals/:id`, with its operations in the order sent. */
  async show({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await proposalsEnabled(user))) return response.notFound(PROPOSALS_NOT_FOUND)
    const owned = await findOwnedProposal(params.id, user)
    if (!owned) return response.notFound(PROPOSAL_NOT_FOUND)
    return response.ok({ proposal: serializeProposal(owned.proposal) })
  }

  /** `POST /proposals/:id/reject-rest`: refuses every operation still pending. */
  async rejectRest({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await proposalsEnabled(user))) return response.notFound(PROPOSALS_NOT_FOUND)
    const owned = await findOwnedProposal(params.id, user)
    if (!owned) return response.notFound(PROPOSAL_NOT_FOUND)

    const result = await rejectRest(owned.project, owned.proposal.id)
    if (result === null) return response.notFound(PROPOSAL_NOT_FOUND)
    if (result === 'not_pending') {
      return response.conflict({
        error: {
          message: 'No operation of this proposal is pending.',
          code: ProposalErrorCode.NotPending,
        },
      })
    }
    return response.ok({ proposal: serializeProposal(await loadProposal(result.id)) })
  }

  /**
   * `POST /proposals/:id/drafts` ("Draft the texts"): one call of the owner's model (the provider
   * the browser keeps, its key read by `resolveCredential`), with no tool, given the structure of
   * the map's domains the pending operations concern, never source code; the texts it writes go
   * through the same path as `PATCH /proposal-items/:id` (`editItem`), on pending operations and
   * their editable texts still as the drift sent them (or empty: an owner's text is kept, `kept`),
   * so no fingerprint moves and no owner's word is lost. Session only, behind the proposals' flags
   * and `code-maps`. 409 `not_code` for an agent's proposal (O6), `not_pending` when nothing
   * waits, `nothing_to_draft`, `code_map_gone`; 502 `{ reason }` when the provider fails. Nothing
   * of the prompt or the answer is logged: counts only.
   */
  async drafts({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await proposalsEnabled(user)) || !(await isFeatureEnabled(FeatureFlagKey.CodeMaps, user)))
      return response.notFound(PROPOSALS_NOT_FOUND)
    const input = await request.validateUsing(draftProposalTextsInput)
    const owned = await findOwnedProposal(params.id, user)
    if (!owned) return response.notFound(PROPOSAL_NOT_FOUND)
    const { proposal, project } = owned
    const refuse = (code: ProposalErrorCode, message: string) =>
      response.conflict({ error: { message, code } })
    if (proposal.origin !== ProposalOrigin.Code)
      return refuse(
        ProposalErrorCode.NotCode,
        'Only a proposal computed from a code map can be drafted.',
      )
    if (!proposal.items.some((item) => item.status === ProposalItemStatus.Pending))
      return refuse(ProposalErrorCode.NotPending, 'No operation of this proposal is pending.')
    const { draftable, kept: keptBefore } = draftableItems(proposal.items)
    if (draftable.length === 0)
      return refuse(
        ProposalErrorCode.NothingToDraft,
        'No pending operation of this proposal has a text left to draft.',
      )
    const codeMap = proposal.codeMapId ? await CodeMap.find(proposal.codeMapId) : null
    if (!codeMap?.storageKey)
      return refuse(ProposalErrorCode.CodeMapGone, 'The code map of this proposal was deleted.')

    const { provider } = input
    const built = await userLanguageModel(provider, user)
    if ('problem' in built)
      return response.unprocessableEntity({ error: { message: built.problem } })
    if ('notFound' in built) return response.notFound(SUBSCRIPTION_NOT_FOUND)
    const log = { proposalId: proposal.id, kind: provider.kind, model: provider.model }
    if ('reason' in built) {
      logger.warn({ ...log, reason: built.reason }, 'proposal drafts failed')
      return response.badGateway(llmFailure(built.reason))
    }

    const source = draftSource(
      proposal.items,
      await readCodeMapFile(codeMap.storageKey),
      input.locale ?? 'en',
    )
    const started = performance.now()
    let result: Awaited<ReturnType<typeof draftProposalTexts>>
    try {
      result = await draftProposalTexts(built.model, source)
    } catch (error) {
      if (!(error instanceof LlmCallError)) throw error
      const durationMs = Math.round(performance.now() - started)
      logger.warn({ ...log, durationMs, reason: error.reason }, 'proposal drafts failed')
      return response.badGateway(llmFailure(error.reason))
    }
    let drafted = 0
    let kept = keptBefore
    for (const { id, ...texts } of result.drafts) {
      // Checked again under the item's lock: a text the owner edits meanwhile is kept too.
      const edited = await editItem(project, id, texts, { onlyUnedited: true })
      if (edited.outcome === 'edited') drafted += 1
      if (edited.outcome === 'edited' || edited.outcome === 'kept') kept += edited.kept.length
    }
    logger.info(
      {
        ...log,
        durationMs: Math.round(performance.now() - started),
        sent: source.operations.length,
        modules: source.modules.length,
        answered: result.drafts.length,
        drafted,
        kept,
        dropped: result.dropped,
        omitted: result.omitted,
      },
      'proposal drafts',
    )
    const answer: ProposalDraftsOutput = {
      proposal: serializeProposal(await loadProposal(proposal.id)),
      drafted,
      kept,
      dropped: result.dropped,
      omitted: result.omitted,
    }
    return response.ok(answer)
  }
}
