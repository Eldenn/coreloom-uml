import type { HttpContext } from '@adonisjs/core/http'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import {
  PROPOSAL_NOT_FOUND,
  PROPOSALS_NOT_FOUND,
  ProposalErrorCode,
  ProposalItemStatus,
  ProposalStatus,
} from '#app/architecture-proposals/constants/proposal'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import { serializeProposal } from '#app/architecture-proposals/serializers/architecture-proposal-serializer'
import {
  findOwnedProposal,
  loadProposal,
  proposalsEnabled,
} from '#app/architecture-proposals/services/owned-proposal'
import { rejectRest } from '#app/architecture-proposals/services/proposal-reviews'
import { listProposalsInput } from '#app/architecture-proposals/validators/architecture-proposals-input'
import type { ProposalsCountOutput } from '#app/architecture-proposals/validators/architecture-proposals-output'
import { waitingProposals } from '#app/decisions/services/agent-proposals'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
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

    const query = ArchitectureProposal.query()
      .where('projectId', project.id)
      .preload('items')
      .orderBy('id', 'desc')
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
}
