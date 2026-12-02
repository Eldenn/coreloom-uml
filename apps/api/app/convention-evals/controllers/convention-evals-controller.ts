import type { HttpContext } from '@adonisjs/core/http'
import {
  AGENT_CONFIG_NOT_FOUND,
  findOwnedAgentConfig,
} from '#app/agent-configs/services/owned-agent-config'
import {
  CONVENTION_EVAL_BUSY,
  CONVENTION_EVAL_RUN_NOT_FOUND,
  CONVENTION_EVAL_TASKS_INACTIVE,
  CONVENTION_EVALS_NOT_FOUND,
  REFUSAL_MESSAGES,
} from '#app/convention-evals/constants/convention-evals'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import {
  serializeConventionEvalRun,
  serializeConventionEvalTrial,
} from '#app/convention-evals/serializers/convention-eval-serializer'
import { conventionReport } from '#app/convention-evals/services/convention-report'
import { type EvalPlan, fixedTasksOf, planEval } from '#app/convention-evals/services/eval-plan'
import { activeTasks, startConventionEval } from '#app/convention-evals/services/eval-start'
import { conventionEvalsAvailable } from '#app/convention-evals/services/evals-available'
import {
  listConventionEvalsInput,
  planConventionEvalInput,
  startConventionEvalInput,
} from '#app/convention-evals/validators/convention-evals-input'
import type {
  ConventionEvalPlanOutput,
  ConventionEvalRunDetailOutput,
  ConventionEvalRunListOutput,
  ConventionEvalStartOutput,
} from '#app/convention-evals/validators/convention-evals-output'
import { SUBSCRIPTION_NOT_FOUND } from '#app/llm-connections/constants/llm-connections'
import { paginate } from '#app/shared/pagination/paginate'

/** Behind the `convention-evals` flag and E2B: 404 to anyone without either. */
const available = conventionEvalsAvailable

const planOutput = (plan: EvalPlan, keptTaskIds: number[]): ConventionEvalPlanOutput => ({
  path: plan.path,
  agent: plan.agent,
  label: plan.label,
  rules: plan.rules,
  tasks: plan.tasks,
  conditions: [...plan.conditions],
  attempts: plan.attempts,
  trials: plan.trials,
  estimate: plan.estimate,
  pricesCheckedOn: plan.pricesCheckedOn,
  capUsd: plan.capUsd,
  maxTokens: plan.maxTokens,
  refusal: plan.refusal,
  keptTaskIds,
})

/**
 * Convention tests of an agent configuration, for its owner (404 otherwise, and to everyone while
 * the `convention-evals` flag is off). Starting one answers 202 at once with the run id: a test
 * lasts minutes, longer than the production proxy keeps a request. The run is the job's
 * (`RunConventionEvalJob`): these routes call no model and reach no sandbox.
 */
export default class ConventionEvalsController {
  /**
   * `GET /agent-configs/:id/evals/plan?kind=&model=&taskIds[]=`: what a test would run (with the
   * assistant's tasks named), or why it cannot.
   */
  async plan({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await available(user))) return response.notFound(CONVENTION_EVALS_NOT_FOUND)
    const config = await findOwnedAgentConfig(params.id, user)
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)
    const {
      kind,
      model,
      taskIds = [],
    } = await request.validateUsing(planConventionEvalInput, { data: request.qs() })
    const kept = await activeTasks(config)
    const generated = kept.filter((task) => taskIds.includes(task.id))
    if (generated.length !== taskIds.length) {
      return response.unprocessableEntity(CONVENTION_EVAL_TASKS_INACTIVE)
    }
    const plan = await planEval(config, { kind, model }, user, {
      fixed: await fixedTasksOf(config),
      generated,
    })
    if ('notFound' in plan) return response.notFound(SUBSCRIPTION_NOT_FOUND)
    return response.ok(
      planOutput(
        plan,
        kept.map((task) => task.id),
      ),
    )
  }

  /** `POST /agent-configs/:id/evals`: starts a test; 409 while one runs for the account. */
  async store({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await available(user))) return response.notFound(CONVENTION_EVALS_NOT_FOUND)
    const config = await findOwnedAgentConfig(params.id, user)
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)
    const { provider, taskIds = [] } = await request.validateUsing(startConventionEvalInput)
    if (taskIds.length > 0 && (await activeTasks(config, taskIds)).length !== taskIds.length) {
      return response.unprocessableEntity(CONVENTION_EVAL_TASKS_INACTIVE)
    }

    const started = await startConventionEval(config, provider, user, undefined, taskIds)
    if ('notFound' in started) return response.notFound(SUBSCRIPTION_NOT_FOUND)
    if ('refusal' in started) {
      return response.unprocessableEntity({
        error: { message: REFUSAL_MESSAGES[started.refusal] },
        refusal: started.refusal,
      })
    }
    if ('busy' in started) return response.conflict(CONVENTION_EVAL_BUSY)
    const output: ConventionEvalStartOutput = { runId: started.runId }
    return response.accepted(output)
  }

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
