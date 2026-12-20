import type { RequirementVerdictValue } from '@coreloom-uml/llm'
import type { RequirementVerdictResolution } from '#app/requirement-verdicts/constants/requirement-reviews'
import type {
  RequirementCategory,
  RequirementPriority,
} from '#app/requirements/constants/requirement'

/** `GET /projects/:id/requirement-reviews/estimate?kind=&model=&capUsd=` */
export type RequirementReviewEstimateOutput = {
  /** The newest ready map a session would read, or null when the project has none. */
  codeMapId: number | null
  /**
   * The requirements a session can judge: a confirmed link to a node of the newest map that
   * names a file (folders, a domain or a module, are not read). Only these are counted.
   */
  requirementIds: number[]
  /** Requirements with confirmed links that name no file a verdict can read: not counted. */
  unreadableRequirementIds: number[]
  /** Whether the provider has a price table: if not, the cap is in tokens. */
  priced: boolean
  /** The bound of one verdict call: the most it may use (not an estimate). */
  perCall: { inputTokens: number; outputTokens: number; usd: number | null }
  /** The most judging every counted requirement may use. */
  totalTokens: number
  totalUsd: number | null
  /** The cap this estimate is computed for (the one asked, else the default); null if unpriced. */
  capUsd: number | null
  /** How many requirements that cap (or the token cap) allows at worst. */
  requirementsAllowed: number
  /** The cap a session takes unless the owner picks another (US dollars), or its token cap. */
  defaultCapUsd: number | null
  capTokens: number | null
  /** The lowest cap accepted: the configured minimum, or one call's bound when higher. */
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
  /** What the session counted: settled calls, plus the bound of a call under way. */
  spentUsd: number
  tokens: { input: number; cachedInput: number; cacheWrite: number; output: number }
  calls: number
  /** Whether the session holds a sandbox (it may still have ended on E2B's side). */
  sandboxHeld: boolean
  ended: boolean
  /** Older than its maximum age: no verdict any more, open a new session. */
  expired: boolean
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

/** A business module a rule pass can run on, and what it would read. */
export type RuleModuleOutput = {
  /** Its key in the code graph: what `POST /requirement-reviews/:id/rule-proposals` takes. */
  key: string
  /** `domain` (a business module the map declares) or `module` (a folder, where it has none). */
  kind: 'domain' | 'module'
  name: string
  path: string
  /** Its validators, guards, routes and jobs: the nodes a pass reads (files within the bounds). */
  nodes: { validators: number; guards: number; routes: number; jobs: number }
  /** Whether it has any node to read: a module with none is never sent. */
  readable: boolean
}

/** `GET /projects/:id/requirement-reviews/rule-modules?kind=&model=&capUsd=` */
export type RuleModulesOutput = {
  /**
   * The project's open review session (not ended), whose map is listed: null when it has none,
   * and then no module is listed and the screen asks the owner to open a session. `expired`: the
   * session is past its age, a pass would answer 409 `expired`. `passes`: those it made, and at most.
   */
  review: { id: number; expired: boolean; passes: { made: number; max: number } } | null
  /** The map the session reads, or null without a session or when its map was deleted. */
  codeMapId: number | null
  /** Every business module of that map's code graph, by key. */
  modules: RuleModuleOutput[]
  /** Whether the provider has a price table: if not, the cap is in tokens. */
  priced: boolean
  /** The bound of one rule pass: the most it may use (not an estimate). */
  perCall: { inputTokens: number; outputTokens: number; usd: number | null }
  /** The most a pass on every readable module may use. */
  totalTokens: number
  totalUsd: number | null
  /** The cap this estimate is computed for (the one asked, else the default); null if unpriced. */
  capUsd: number | null
  /** How many passes that cap (or the token cap) allows at worst, verdicts aside. */
  passesAllowed: number
  /** Passes one session makes at most. */
  passesPerReview: number
  pricesCheckedOn: string
}

/** One piece of evidence of a proposed rule: a pointer at the session's commit, never source. */
export type RuleEvidenceOutput = VerdictEvidenceOutput

/**
 * One rule the module's code applies, proposed as a requirement: stored nowhere. The owner accepts
 * it through `POST /projects/:id/requirements` (statement, category, priority), then may link
 * `codeKeys` through `POST /requirements/:id/code-links`.
 */
export type RuleProposalOutput = {
  statement: string
  category: RequirementCategory
  priority: RequirementPriority
  evidence: RuleEvidenceOutput[]
  /** Code keys of the nodes it rests on: nodes of the session's map a requirement may link. */
  codeKeys: string[]
}

/** `POST /requirement-reviews/:id/rule-proposals` */
export type RuleProposalsOutput = {
  moduleKey: string
  /** The session's commit, the one the evidence points at. */
  commit: string
  proposals: RuleProposalOutput[]
  review: RequirementReviewOutput
  /** Rule passes the session made (this one included) and may make: apart from its verdicts. */
  passes: { made: number; max: number }
  /** Rules dropped by the checks, and pieces of evidence dropped, counted. */
  dropped: {
    invalid: number
    filtered: number
    unanchored: number
    duplicate: number
    extra: number
    evidence: number
  }
  /** Files read and files left out by the bounds. */
  files: { read: number; omitted: number }
}
