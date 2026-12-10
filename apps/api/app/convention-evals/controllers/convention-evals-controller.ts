import type { HttpContext } from '@adonisjs/core/http'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { DateTime } from 'luxon'
import {
  AGENT_CONFIG_NOT_FOUND,
  findOwnedAgentConfig,
} from '#app/agent-configs/services/owned-agent-config'
import {
  CONVENTION_EVAL_NOT_ENDED,
  CONVENTION_EVAL_RUN_NOT_FOUND,
  CONVENTION_EVAL_TRIAL_NO_OUTPUT,
  CONVENTION_EVAL_TRIAL_NOT_FOUND,
  CONVENTION_EVALS_NOT_FOUND,
  ENDED_STATUSES,
} from '#app/convention-evals/constants/convention-evals'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import ConventionEvalTrial from '#app/convention-evals/models/convention-eval-trial'
import {
  serializeConventionEvalRun,
  serializeConventionEvalTrial,
} from '#app/convention-evals/serializers/convention-eval-serializer'
import { conventionReport } from '#app/convention-evals/services/convention-report'
import { conventionTrend } from '#app/convention-evals/services/convention-trend'
import { conventionEvalsAvailable } from '#app/convention-evals/services/evals-available'
import { keptTasks } from '#app/convention-evals/services/task-store'
import { canTakeVerdict } from '#app/convention-evals/services/trial-verdict'
import {
  judgeTrialInput,
  listConventionEvalsInput,
} from '#app/convention-evals/validators/convention-evals-input'
import type {
  ConventionEvalRunDetailOutput,
  ConventionEvalRunListOutput,
  ConventionEvalTrialOutput,
  ConventionKeptTaskListOutput,
  ConventionTrendOutput,
} from '#app/convention-evals/validators/convention-evals-output'
import { paginate } from '#app/shared/pagination/paginate'

/** Counts, as `waiting`, a run's trials that can take a verdict and have none. */
const waitingTrials = (query: ModelQueryBuilderContract<typeof ConventionEvalTrial>) =>
  query.whereNotNull('output').whereNull('owner_verdict').as('waiting')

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
      ConventionEvalRun.query()
        .where('agentConfigId', config.id)
        .withCount('trials', waitingTrials)
        .orderBy('id', 'desc'),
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
      .withCount('trials', waitingTrials)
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

  /** `GET /agent-configs/:id/evals/trend`: the owner's verdicts of the newest `done` runs. */
  async trend({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await available(user))) return response.notFound(CONVENTION_EVALS_NOT_FOUND)
    const config = await findOwnedAgentConfig(params.id, user)
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)
    const output: ConventionTrendOutput = await conventionTrend(config.id)
    return response.ok(output)
  }

  /** `GET /agent-configs/:id/evals/tasks`: the configuration's kept tasks with their state. */
  async tasks({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await available(user))) return response.notFound(CONVENTION_EVALS_NOT_FOUND)
    const config = await findOwnedAgentConfig(params.id, user)
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)
    const pagination = await request.validateUsing(listConventionEvalsInput, {
      data: request.qs(),
    })
    const output: ConventionKeptTaskListOutput = await keptTasks(config, pagination)
    return response.ok(output)
  }

  /**
   * `PATCH /agent-configs/:id/evals/:runId/trials/:trialId`: set, change or remove (null) the
   * owner's verdict on a trial of an ended run that stored an output.
   */
  async judge({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await available(user))) return response.notFound(CONVENTION_EVALS_NOT_FOUND)
    const config = await findOwnedAgentConfig(params.id, user)
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)
    const run = await ConventionEvalRun.query()
      .where('id', params.runId)
      .where('agentConfigId', config.id)
      .first()
    if (!run) return response.notFound(CONVENTION_EVAL_RUN_NOT_FOUND)
    const trial = await ConventionEvalTrial.query()
      .where('id', params.trialId)
      .where('runId', run.id)
      .first()
    if (!trial) return response.notFound(CONVENTION_EVAL_TRIAL_NOT_FOUND)
    const { verdict } = await request.validateUsing(judgeTrialInput)
    if (!ENDED_STATUSES.includes(run.status)) return response.conflict(CONVENTION_EVAL_NOT_ENDED)
    if (!canTakeVerdict(trial)) {
      return response.unprocessableEntity(CONVENTION_EVAL_TRIAL_NO_OUTPUT)
    }
    trial.ownerVerdict = verdict
    trial.ownerVerdictAt = verdict === null ? null : DateTime.now()
    await trial.save()
    const output: ConventionEvalTrialOutput = serializeConventionEvalTrial(trial)
    return response.ok(output)
  }
}
