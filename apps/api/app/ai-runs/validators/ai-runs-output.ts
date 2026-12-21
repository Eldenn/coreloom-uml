import type { AiRunKind, AiRunOutcome, AiRunStatus } from '#app/ai-runs/constants/ai-runs'

export type AiRunOutput = {
  id: number
  projectId: number
  kind: AiRunKind
  status: AiRunStatus
  provider: { kind: string; model: string }
  capUsd: number | null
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
