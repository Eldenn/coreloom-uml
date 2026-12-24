import type { HttpContext } from '@adonisjs/core/http'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import {
  acceptRuleProposal,
  acceptRuleProposals,
  deleteProjectRuleProposals,
  deleteRuleProposals,
  findOwnedRuleProposal,
  projectRuleProposals,
  serializeRuleProposal,
} from '#app/requirement-verdicts/services/code-rule-proposals'
import {
  codeRulesEnabled,
  REQUIREMENT_VERDICTS_NOT_FOUND,
} from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import { ruleProposalBatchInput } from '#app/requirement-verdicts/validators/code-rule-proposals-input'
import type {
  AcceptedCodeRuleOutput,
  CodeRuleProposalsOutput,
  DeletedCodeRulesOutput,
} from '#app/requirement-verdicts/validators/code-rule-proposals-output'
import { REQUIREMENTS_FULL } from '#app/requirements/services/requirement-writes'

const CODE_RULE_PROPOSAL_NOT_FOUND = { error: { message: 'Rule proposal not found' } } as const

/**
 * The rules found in the code that wait for the owner: listed, deleted, or accepted as a
 * requirement, one or several at once. Session only, owner-scoped (404), behind `codeRulesEnabled` (404 while off).
 */
export default class CodeRuleProposalsController {
  /** `GET /projects/:id/code-rule-proposals`: every waiting proposal, by module then id. */
  async index({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeRulesEnabled(user))) return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const answer: CodeRuleProposalsOutput = {
      data: (await projectRuleProposals(project.id)).map(serializeRuleProposal),
    }
    return response.ok(answer)
  }

  /** `DELETE /projects/:id/code-rule-proposals`: deletes them all. */
  async destroyAll({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeRulesEnabled(user))) return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    await deleteProjectRuleProposals(project.id)
    return response.noContent()
  }

  /**
   * `POST /projects/:id/code-rule-proposals/accept`: the rules named become requirements, all or
   * nothing, their code keys still in the newest ready map linked; 409 when there is no room for
   * all of them, nothing accepted. An id that is no waiting rule of the project counts as missing.
   */
  async acceptMany({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeRulesEnabled(user))) return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const { ids } = await request.validateUsing(ruleProposalBatchInput)
    const accepted = await acceptRuleProposals(project, ids)
    if (accepted === 'full') return response.conflict(REQUIREMENTS_FULL)
    return response.ok(accepted)
  }

  /** `POST /projects/:id/code-rule-proposals/delete`: deletes the rules named. */
  async destroyMany({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeRulesEnabled(user))) return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const { ids } = await request.validateUsing(ruleProposalBatchInput)
    const answer: DeletedCodeRulesOutput = { deleted: await deleteRuleProposals(project.id, ids) }
    return response.ok(answer)
  }

  /** `DELETE /code-rule-proposals/:id`. */
  async destroy({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeRulesEnabled(user))) return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const proposal = await findOwnedRuleProposal(params.id, user)
    if (!proposal) return response.notFound(CODE_RULE_PROPOSAL_NOT_FOUND)
    await proposal.delete()
    return response.noContent()
  }

  /**
   * `POST /code-rule-proposals/:id/accept`: the proposal becomes a requirement (201), its code
   * keys still in the newest ready map linked; 409 at the project's requirements limit, the
   * proposal kept.
   */
  async accept({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeRulesEnabled(user))) return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const proposal = await findOwnedRuleProposal(params.id, user)
    const project = proposal ? await findOwnedProject(proposal.projectId, user) : null
    if (!proposal || !project) return response.notFound(CODE_RULE_PROPOSAL_NOT_FOUND)
    const accepted = await acceptRuleProposal(proposal, project)
    if (accepted === 'not_found') return response.notFound(CODE_RULE_PROPOSAL_NOT_FOUND)
    if (accepted === 'full') return response.conflict(REQUIREMENTS_FULL)
    const answer: AcceptedCodeRuleOutput = {
      requirementId: accepted.requirement.id,
      linked: accepted.linked,
      leftOut: accepted.leftOut,
    }
    return response.created(answer)
  }
}
