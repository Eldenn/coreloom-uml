import type { HttpContext } from '@adonisjs/core/http'
import {
  AGENT_CONFIG_NOT_FOUND,
  findOwnedAgentConfig,
} from '#app/agent-configs/services/owned-agent-config'
import {
  CONVENTION_EVAL_RUN_NOT_FOUND,
  CONVENTION_EVALS_NOT_FOUND,
} from '#app/convention-evals/constants/convention-evals'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import {
  serializeConventionEvalRun,
  serializeConventionEvalTrial,
} from '#app/convention-evals/serializers/convention-eval-serializer'
import { conventionReport } from '#app/convention-evals/services/convention-report'
import { conventionEvalsAvailable } from '#app/convention-evals/services/evals-available'
import { listConventionEvalsInput } from '#app/convention-evals/validators/convention-evals-input'
import type {
  ConventionEvalRunDetailOutput,
  ConventionEvalRunListOutput,
} from '#app/convention-evals/validators/convention-evals-output'
import { paginate } from '#app/shared/pagination/paginate'

/** Behind the `convention-evals` flag and E2B: 404 to anyone without either. */
const available = conventionEvalsAvailable

/**
 * Convention tests of an agent configuration, for its owner (404 otherwise, and to everyone while
 * the `convention-evals` flag is off). A test is started by accepting the assistant's plan; the
 * run is the job's (`RunConventionEvalJob`): these routes call no model and reach no sandbox.
 */
export default class ConventionEvalsController {
  /** `GET /agent-configs/:id/evals`: the configuration's tests, newest first. */
  async index({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await available(user))) return response.notFound(CONVENTION_EVALS_NOT_FOUND)
    const config = await findOwnedAgentConfig(params.id, user)
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)
    const pagination = await request.validateUsing(listConventionEvalsInput, {
      data: request.qs(),
    })
    const output: ConventionEvalRunListOutput = await paginate(
      ConventionEvalRun.query().where('agentConfigId', config.id).orderBy('id', 'desc'),
      pagination,
      serializeConventionEvalRun,
    )
    return response.ok(output)
  }

  /** `GET /agent-configs/:id/evals/:runId`: one test, its trials and its report, polled while it runs. */
  async show({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await available(user))) return response.notFound(CONVENTION_EVALS_NOT_FOUND)
    const config = await findOwnedAgentConfig(params.id, user)
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)
    const run = await ConventionEvalRun.query()
      .where('id', params.runId)
      .where('agentConfigId', config.id)
      .preload('trials', (query) => query.orderBy('id', 'asc'))
      .first()
    if (!run) return response.notFound(CONVENTION_EVAL_RUN_NOT_FOUND)
    const output: ConventionEvalRunDetailOutput = {
      run: serializeConventionEvalRun(run),
      trials: run.trials.map(serializeConventionEvalTrial),
      report: await conventionReport(run),
    }
    return response.ok(output)
  }
}
