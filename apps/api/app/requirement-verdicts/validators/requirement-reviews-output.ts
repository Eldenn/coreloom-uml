import type { RequirementVerdictValue } from '@coreloom-uml/llm'
import type { RequirementVerdictResolution } from '#app/requirement-verdicts/constants/requirement-reviews'

/** `GET /projects/:id/requirement-reviews/estimate` */
export type RequirementReviewEstimateOutput = {
  /** The newest ready map a session would read, or null when the project has none. */
  codeMapId: number | null
  /** The requirements a session can judge: those with a confirmed, non-orphaned link. */
  requirementIds: number[]
  /** Whether the provider has a price table: if not, the cap is in tokens. */
  priced: boolean
  /** The most one verdict may use. */
  perRequirement: { inputTokens: number; outputTokens: number; usd: number | null }
  /** The most judging every requirement may use. */
  totalTokens: number
  totalUsd: number | null
  /** The cap a session takes unless the owner picks another (US dollars), or its token cap. */
  defaultCapUsd: number | null
  capTokens: number | null
  minCapUsd: number
  maxCapUsd: number
  /** The date the price table was checked. */
  pricesCheckedOn: string
}

export type RequirementReviewOutput = {
  id: number
  projectId: number
  codeMapId: number | null
  commit: string
  provider: { kind: string; model: string }
  capUsd: number | null
  capTokens: number | null
  spentUsd: number
  tokens: { input: number; cachedInput: number; cacheWrite: number; output: number }
  calls: number
  /** Whether the session holds a sandbox (it may still have ended on E2B's side). */
  sandboxHeld: boolean
  ended: boolean
  createdAt: string
}

/** One piece of evidence: a pointer, never source. */
export type VerdictEvidenceOutput = {
  path: string
  fromLine: number
  toLine: number
  /** The lines on GitHub at the verdict's commit; null for a repository not on github.com. */
  url: string | null
}

export type RequirementVerdictOutput = {
  id: number
  requirementId: number
  reviewId: number | null
  codeMapId: number | null
  commit: string
  verdict: RequirementVerdictValue
  comment: string
  missing: string[]
  evidence: VerdictEvidenceOutput[]
  provider: { kind: string; model: string }
  resolution: RequirementVerdictResolution
  /** The code it read changed in a newer map, or cannot be told unchanged. */
  stale: boolean
  createdAt: string
  updatedAt: string
}

/** `POST /requirement-reviews/:id/verdicts` */
export type RequirementVerdictJudgedOutput = {
  verdict: RequirementVerdictOutput
  review: RequirementReviewOutput
  /** Evidence dropped (lines not read) and sentences removed (quotes of the source and such). */
  dropped: { evidence: number; sentences: number }
  /** Files read and files left out by the bounds. */
  files: { read: number; omitted: number }
}

/** `GET /projects/:id/requirement-verdicts` */
export type RequirementVerdictsOutput = {
  verdicts: RequirementVerdictOutput[]
}
