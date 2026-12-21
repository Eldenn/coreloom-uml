import db from '@adonisjs/lucid/services/db'
import {
  ACTIVE_RUN_STATUSES,
  AI_RUN_LIMITS,
  type AiRunKind,
  AiRunOutcome,
  AiRunStatus,
  ONE_ACTIVE_RUN_INDEX,
} from '#app/ai-runs/constants/ai-runs'
import AiRun from '#app/ai-runs/models/ai-run'
import type { AiRunOutput } from '#app/ai-runs/validators/ai-runs-output'
import type { ProviderKind } from '#app/llm-connections/constants/llm-connections'
import type Project from '#app/projects/models/project'
import { PgErrorCode } from '#app/shared/database/pg-error'

export type StartRunInput = {
  kind: AiRunKind
  /** Ids and keys only: module keys, requirement ids. */
  params: Record<string, unknown>
  provider: { kind: ProviderKind; model: string }
  capUsd?: number
}

function isActiveRunConflict(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    error.code === PgErrorCode.UniqueViolation &&
    'constraint' in error &&
    error.constraint === ONE_ACTIVE_RUN_INDEX
  )
}

/**
 * Records a queued run of the project's owner, then hands its id to `job` (the kind's dispatch).
 * `'run_in_progress'` when the project already has an active run, whatever its kind: the partial
 * unique index decides, so two starts at once never both get through. A dispatch that throws ends
 * the run `failed` (`error`) before rethrowing, so it never blocks the project.
 */
export async function startRun(
  project: Project,
  input: StartRunInput,
  job: (runId: number) => Promise<void>,
): Promise<AiRun | 'run_in_progress'> {
  let run: AiRun
  try {
    // In a transaction of its own, so that a refused insert leaves the caller's usable.
    run = await db.transaction((trx) =>
      AiRun.create(
        {
          userId: project.userId,
          projectId: project.id,
          kind: input.kind,
          status: AiRunStatus.Queued,
          providerKind: input.provider.kind,
          providerModel: input.provider.model,
          capUsd: input.capUsd ?? null,
          params: input.params,
          progressDone: 0,
          progressTotal: 0,
          outcome: null,
        },
        { client: trx },
      ),
    )
  } catch (error) {
    if (isActiveRunConflict(error)) return 'run_in_progress'
    throw error
  }
  try {
    await job(run.id)
  } catch (error) {
    await finishRun(run.id, AiRunStatus.Failed, AiRunOutcome.Error)
    throw error
  }
  return run
}

/** The project's queued or running run, whatever its kind, or null. */
export async function activeReviewRun(projectId: number): Promise<AiRun | null> {
  return AiRun.query()
    .where('project_id', projectId)
    .whereIn('status', [...ACTIVE_RUN_STATUSES])
    .first()
}

/** The latest runs of a kind in a project, newest first. */
export async function latestRuns(projectId: number, kind: AiRunKind): Promise<AiRun[]> {
  return AiRun.query()
    .where('project_id', projectId)
    .where('kind', kind)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(AI_RUN_LIMITS.listed)
}

export function runEnded(run: AiRun): boolean {
  return !(ACTIVE_RUN_STATUSES as readonly string[]).includes(run.status)
}

/** Asks an active run to stop: its job reads it between two calls. The first request is kept. */
export async function requestCancel(run: AiRun): Promise<void> {
  await AiRun.query()
    .where('id', run.id)
    .whereIn('status', [...ACTIVE_RUN_STATUSES])
    .whereNull('cancel_requested_at')
    .update({ cancelRequestedAt: new Date(), updatedAt: new Date() })
}

export async function cancelRequested(runId: number): Promise<boolean> {
  const run = await AiRun.query()
    .where('id', runId)
    .whereNotNull('cancel_requested_at')
    .select('id')
    .first()
  return run !== null
}

/** A queued run starts, with how many items it will go through. */
export async function markRunning(runId: number, total: number): Promise<void> {
  const now = new Date()
  await AiRun.query()
    .where('id', runId)
    .where('status', AiRunStatus.Queued)
    .update({ status: AiRunStatus.Running, startedAt: now, progressTotal: total, updatedAt: now })
}

/** How many items a running run has gone through. */
export async function advance(runId: number, done: number): Promise<void> {
  await AiRun.query()
    .where('id', runId)
    .where('status', AiRunStatus.Running)
    .update({ progressDone: done, updatedAt: new Date() })
}

/** How a run ends. */
export type EndedRunStatus = Exclude<AiRunStatus, (typeof ACTIVE_RUN_STATUSES)[number]>

/** Ends an active run; an ended one is left as it ended. */
export async function finishRun(
  runId: number,
  status: EndedRunStatus,
  outcome?: AiRunOutcome,
): Promise<void> {
  const now = new Date()
  await AiRun.query()
    .where('id', runId)
    .whereIn('status', [...ACTIVE_RUN_STATUSES])
    .update({ status, outcome: outcome ?? null, endedAt: now, updatedAt: now })
}

export function serializeRun(run: AiRun): AiRunOutput {
  return {
    id: run.id,
    projectId: run.projectId,
    kind: run.kind,
    status: run.status,
    provider: { kind: run.providerKind, model: run.providerModel },
    capUsd: run.capUsd,
    params: run.params,
    progress: { done: run.progressDone, total: run.progressTotal },
    outcome: run.outcome,
    cancelRequested: run.cancelRequestedAt !== null,
    createdAt: run.createdAt.toISO() ?? '',
    startedAt: run.startedAt?.toISO() ?? null,
    endedAt: run.endedAt?.toISO() ?? null,
  }
}
