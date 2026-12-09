// Convention tests, as pure functions: whether a run is still going, its trials paired by task
// for the owner to judge, and the figures the screen shows. Kept apart from the hooks
// (`convention-evals.ts`) so they run in Node unit tests.
import type { client } from '@/lib/client'

export type EvalRunDetail = Awaited<ReturnType<typeof client.api.agentConfigs.evals.show>>
export type EvalRun = EvalRunDetail['run']
export type EvalTrial = EvalRunDetail['trials'][number]
export type EvalRunStatus = EvalRun['status']
export type EvalTokens = EvalRun['tokens']

/** The statuses a run is still going in: the screen asks again while it is in one. */
const ACTIVE_STATUSES: readonly EvalRunStatus[] = ['queued', 'running']

export const isRunActive = (status: EvalRunStatus): boolean => ACTIVE_STATUSES.includes(status)

/** Subscriptions are not billed per token: their cost is what a key would have paid. */
const SUBSCRIPTION_KINDS: readonly string[] = ['claude-code', 'openai-codex']

export const isSubscriptionKind = (kind: string): boolean => SUBSCRIPTION_KINDS.includes(kind)

/** One task of a run: its trials without the conventions and with them, attempts in order. */
export interface TrialPair {
  taskId: string
  rule: EvalTrial['rule']
  none: EvalTrial[]
  full: EvalTrial[]
}

/** The trials of a run by task, in the order the tasks ran: what the owner reads side by side. */
export function pairTrials(trials: readonly EvalTrial[]): TrialPair[] {
  const pairs = new Map<string, TrialPair>()
  for (const trial of trials) {
    if (trial.condition !== 'none' && trial.condition !== 'full') continue
    let pair = pairs.get(trial.taskId)
    if (!pair) {
      pair = { taskId: trial.taskId, rule: trial.rule, none: [], full: [] }
      pairs.set(trial.taskId, pair)
    }
    pair[trial.condition].push(trial)
  }
  const byAttempt = (a: EvalTrial, b: EvalTrial) => a.attempt - b.attempt
  return [...pairs.values()].map((pair) => ({
    ...pair,
    none: pair.none.sort(byAttempt),
    full: pair.full.sort(byAttempt),
  }))
}

/** Every token a run or a trial counted, whatever its price class. */
export const totalTokens = (tokens: EvalTokens): number =>
  tokens.input + tokens.cachedInput + tokens.cacheWrite + tokens.output

/** How long a run took, or has taken so far, in milliseconds; null before it starts. */
export function runDurationMs(
  run: Pick<EvalRun, 'startedAt' | 'endedAt'>,
  now: number,
): number | null {
  if (!run.startedAt) return null
  const start = Date.parse(run.startedAt)
  const end = run.endedAt ? Date.parse(run.endedAt) : now
  if (Number.isNaN(start) || Number.isNaN(end)) return null
  return Math.max(0, end - start)
}

/** A duration as whole minutes and the seconds left, for `Intl` to write. */
export function durationParts(ms: number): { minutes: number; seconds: number } {
  const total = Math.round(ms / 1000)
  return { minutes: Math.floor(total / 60), seconds: total % 60 }
}

/**
 * The run to show when the owner has not picked one: the newest of the list still going, so a
 * run started before a reload comes back on its own.
 */
export function activeRunId(runs: readonly Pick<EvalRun, 'id' | 'status'>[]): number | null {
  return runs.find((run) => isRunActive(run.status))?.id ?? null
}

/** The failure reasons the screen has words for; any other reads as a generic failure. */
export const EVAL_FAILURE_REASONS = [
  'cap_reached',
  'time_limit',
  'leaked',
  'interrupted',
  'sandbox_unavailable',
  'runner_failed',
  'grading_failed',
  'agent_error',
  'agent_timeout',
  'credential_unavailable',
  'nothing_to_test',
] as const
export type EvalFailureReason = (typeof EVAL_FAILURE_REASONS)[number]

export const knownFailureReason = (reason: string | null): EvalFailureReason | null =>
  reason && (EVAL_FAILURE_REASONS as readonly string[]).includes(reason)
    ? (reason as EvalFailureReason)
    : null
