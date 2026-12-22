import type { AiRunKind, AiRunOutcome, AiRunStatus } from '#app/ai-runs/constants/ai-runs'

export type AiRunOutput = {
  id: number
  projectId: number
  kind: AiRunKind
  status: AiRunStatus
  provider: { kind: string; model: string }
  /** The cap of the run's session once it has one, else the cap the run takes (null: capped in tokens). */
  capUsd: number | null
  /** The session's cap in tokens, for a provider with no price table; null otherwise. */
  capTokens: number | null
  /** What the run's session counted so far; null until the job opened it. */
  spentUsd: number | null
  tokens: { input: number; cachedInput: number; cacheWrite: number; output: number } | null
  params: Record<string, unknown>
  progress: { done: number; total: number }
  /** Why it ended as it did (a reason code), or null. */
  outcome: AiRunOutcome | null
  cancelRequested: boolean
  createdAt: string
  startedAt: string | null
  endedAt: string | null
}

/** `GET /projects/:id/ai-runs?kind=`: the latest runs of that kind, newest first. */
export type AiRunsOutput = { data: AiRunOutput[] }
