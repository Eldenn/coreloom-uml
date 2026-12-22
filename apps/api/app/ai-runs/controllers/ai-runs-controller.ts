import type { HttpContext } from '@adonisjs/core/http'
import { AI_RUN_NOT_FOUND, AiRunKind } from '#app/ai-runs/constants/ai-runs'
import AiRun from '#app/ai-runs/models/ai-run'
import {
  latestRuns,
  requestCancel,
  runEnded,
  runSpends,
  serializeRun,
} from '#app/ai-runs/services/ai-runs'
import { listAiRunsInput } from '#app/ai-runs/validators/ai-runs-input'
import type { AiRunsOutput } from '#app/ai-runs/validators/ai-runs-output'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import {
  codeRulesEnabled,
  REQUIREMENT_VERDICTS_NOT_FOUND,
  requirementVerdictsEnabled,
} from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import type User from '#app/users/models/user'

/** Whether the feature a kind of run belongs to is on for the caller: 404 otherwise. */
function kindEnabled(kind: AiRunKind, user: User): Promise<boolean> {
  return kind === AiRunKind.CodeRules ? codeRulesEnabled(user) : requirementVerdictsEnabled(user)
}

const RUN_ENDED = { error: { message: 'This run has already ended', code: 'run_ended' } } as const

/**
 * The runs of the owner's model as jobs: read and cancelled here, started by each kind's own
 * route. Session only, owner-scoped (404), behind the kind's feature flags (404 while off).
 */
export default class AiRunsController {
  /** `GET /projects/:id/ai-runs?kind=`: the latest runs of that kind, newest first. */
  async index({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const { kind } = await request.validateUsing(listAiRunsInput)
    if (!(await kindEnabled(kind, user))) return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    const runs = await latestRuns(project.id, kind)
    const spends = await runSpends(runs.map((run) => run.id))
    const answer: AiRunsOutput = {
      data: runs.map((run) => serializeRun(run, spends.get(run.id) ?? null)),
    }
    return response.ok(answer)
  }

  /** `POST /ai-runs/:id/cancel`: asks the run's job to stop. 409 once the run has ended. */
  async cancel({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const run = await AiRun.find(params.id)
    if (
      !run ||
      !(await kindEnabled(run.kind, user)) ||
      !(await findOwnedProject(run.projectId, user))
    )
      return response.notFound(AI_RUN_NOT_FOUND)
    if (runEnded(run)) return response.conflict(RUN_ENDED)
    await requestCancel(run)
    return response.noContent()
  }
}
