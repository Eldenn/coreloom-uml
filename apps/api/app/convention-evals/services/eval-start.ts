import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { CATALOG_VERSION } from '@coreloom-uml/catalog'
import type { ProviderSettings } from '@coreloom-uml/llm'
import { DateTime } from 'luxon'
import type AgentConfig from '#app/agent-configs/models/agent-config'
import {
  EvalFailureReason,
  type EvalRefusal,
  EvalRunStatus,
} from '#app/convention-evals/constants/convention-evals'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import type ConventionEvalTask from '#app/convention-evals/models/convention-eval-task'
import { acquireEvalLock, releaseEvalLock } from '#app/convention-evals/services/eval-lock'
import { type EvalPlan, fixedTasksOf, planEval } from '#app/convention-evals/services/eval-plan'
import { taskStates } from '#app/convention-evals/services/task-store'
import RunConventionEvalJob, {
  type RunConventionEvalJobData,
} from '#app/jobs/run-convention-eval_job'
import type User from '#app/users/models/user'

export type EvalStart =
  | { notFound: true }
  | { refusal: EvalRefusal; plan: EvalPlan }
  | { busy: true; plan: EvalPlan }
  | { runId: number; plan: EvalPlan }

type Dispatch = (data: RunConventionEvalJobData) => Promise<unknown>
const dispatchJob: Dispatch = (data) => RunConventionEvalJob.dispatch(data)

/** The active assistant tasks of `config`, oldest first: all of them, or those among `ids`. */
export async function activeTasks(
  config: AgentConfig,
  ids?: readonly number[],
  client?: TransactionClientContract,
): Promise<ConventionEvalTask[]> {
  return (await taskStates(config, client))
    .filter(({ row, state }) => state === 'active' && (!ids || ids.includes(row.id)))
    .map(({ row }) => row)
}

/**
 * Starts a convention test of the owner's configuration, as `POST /agent-configs/:id/evals` does
 * (and `node ace evals:pilot`): the plan first (a refusal stops it), then the run row with the
 * assistant's tasks it runs (`generatedTaskIds`, the active ones among them; none by default),
 * the account's slot held for that row (`busy` when another run holds it), and the job queued
 * with ids and kinds only. The caller checks ownership and the flag. `dispatch` is the job's own
 * unless the pilot command runs the job in its own process.
 */
export async function startConventionEval(
  config: AgentConfig,
  provider: ProviderSettings,
  user: User,
  dispatch: Dispatch = dispatchJob,
  generatedTaskIds: readonly number[] = [],
): Promise<EvalStart> {
  const generated = generatedTaskIds.length > 0 ? await activeTasks(config, generatedTaskIds) : []
  const plan = await planEval(config, provider, user, {
    fixed: await fixedTasksOf(config),
    generated,
  })
  if ('notFound' in plan) return plan
  if (plan.refusal) return { refusal: plan.refusal, plan }
  const run = await db.transaction((trx) =>
    createEvalRun(config, provider, user, plan, generated, trx),
  )
  if (!(await queueEvalRun(run, user, provider, dispatch))) return { busy: true, plan }
  return { runId: run.id, plan }
}

/**
 * The run row of a plan that refuses nothing, and the assistant's tasks it runs
 * (`convention_eval_run_tasks`), in the caller's transaction: queue it once that commits.
 */
export async function createEvalRun(
  config: AgentConfig,
  provider: ProviderSettings,
  user: User,
  plan: EvalPlan,
  generated: readonly ConventionEvalTask[],
  client: TransactionClientContract,
): Promise<ConventionEvalRun> {
  const run = await ConventionEvalRun.create(
    {
      userId: user.id,
      agentConfigId: config.id,
      path: plan.path,
      agent: plan.agent,
      providerKind: provider.kind,
      model: provider.model,
      status: EvalRunStatus.Queued,
      failureReason: null,
      capUsd: plan.capUsd,
      estimateLowUsd: plan.estimate?.lowUsd ?? null,
      estimateHighUsd: plan.estimate?.highUsd ?? null,
      pricesCheckedOn: plan.pricesCheckedOn,
      costUsd: null,
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      trialCount: plan.trials,
      // The revision tested is the one the job renders (it writes it again then).
      configRevision: config.revision,
      catalogVersion: CATALOG_VERSION,
      startedAt: null,
      endedAt: null,
    },
    { client },
  )
  if (generated.length > 0) await run.related('tasks').attach(generated.map((task) => task.id))
  return run
}

/**
 * Holds the account's slot for a committed run, then queues its job with ids and kinds only (the
 * job resolves the credential itself): false, the row deleted, when another run holds the slot.
 * A job that cannot be queued leaves the run `failed` and the slot free, and throws.
 */
export async function queueEvalRun(
  run: ConventionEvalRun,
  user: User,
  provider: Pick<ProviderSettings, 'kind' | 'model'>,
  dispatch: Dispatch = dispatchJob,
): Promise<boolean> {
  // The row first, so the lock holds its id: only this run may renew or free it.
  if (!(await acquireEvalLock(user.id, run.path, String(run.id)))) {
    await run.delete()
    return false
  }
  try {
    await dispatch({ runId: run.id, provider: { kind: provider.kind, model: provider.model } })
  } catch (error) {
    run.status = EvalRunStatus.Failed
    run.failureReason = EvalFailureReason.RunnerFailed
    run.endedAt = DateTime.now()
    await run.save().catch(() => undefined)
    await releaseEvalLock(user.id, String(run.id))
    throw error
  }
  logger.info(
    {
      runId: run.id,
      agentConfigId: run.agentConfigId,
      kind: provider.kind,
      trials: run.trialCount,
    },
    'convention test queued',
  )
  return true
}
