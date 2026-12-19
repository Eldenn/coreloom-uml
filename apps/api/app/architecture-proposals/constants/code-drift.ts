/**
 * The architecture drift computed at each ready code map (`ComputeArchitectureDriftJob`): its
 * fixed English texts and its bounds. Nothing here comes from a map or a model.
 */

/** The summary of every code proposal. */
export const DRIFT_SUMMARY =
  'Differences between the code and the model since the previous code map'

/** The rationale of each operation, by kind: fixed texts, never a value from the map. */
export const DRIFT_RATIONALES = {
  createElement: 'A new module of the code is covered by no element of the model.',
  linkCreated: 'Links the new element to the module of the code it was proposed for.',
  linkByName: 'A new module of the code has the name of this element, which is linked to no code.',
  createRelation:
    'Code covered by the first element now imports or calls code covered by the second, and the model draws no relation between them.',
  removeRelation: 'The code dependencies this relation stood for are gone from the code map.',
  deprecateElement: 'The code this element is linked to is gone from the code map.',
} as const

export const DRIFT_LIMITS = {
  /**
   * How long `codeMapReady` waits for the queue to take the job: the shared Redis connection
   * holds commands while it reconnects, so the dispatch is bounded (as webhooks' `within`).
   */
  queueTimeoutMs: 2000,
  attempts: 3,
  backoffMs: 30_000,
  /**
   * The base maps of pending code proposals `pruneCodeMaps` keeps past `CODE_MAP_LIMITS
   * .perProject` (the newest proposals' first, one per lane): the maps a project may hold past
   * its limit. A lane whose base is gone anyway answers `base_gone`.
   */
  keptBases: 5,
  /**
   * The refused `link_code` operations a drift reads at most (`ownerRefusals`), the newest first,
   * only those to the map's new domains: a refusal past it keeps no place in the window, and
   * `createProposal` still drops its operation.
   */
  refusedLinksRead: 1000,
  /** The new domains' keys compared in one query when reading those refusals. */
  refusalKeysPerQuery: 1000,
} as const

/** The job id of a map's drift: one job per map, whatever calls dispatch. */
export const driftJobId = (codeMapId: number) => `architecture-drift-${codeMapId}`

/** The languages "Draft the texts" writes in. */
export const DRAFT_LOCALES = ['en', 'fr'] as const

/** What one run of the drift did, for its log line (never a value of the map or the model). */
export const DriftOutcome = {
  /** The map is gone, not ready, or holds no file. */
  Missing: 'missing',
  /** `architecture-model`, `architecture-agents` or `code-maps` is off for the map's owner. */
  Off: 'off',
  /** The map has no branch: no lane to compare it in. */
  NoBranch: 'no_branch',
  /** A proposal of this map exists already (a second run stores nothing). */
  Already: 'already',
  /** A newer map of the same lane (repository and branch) already has its code proposal. */
  Superseded: 'superseded',
  /** The project holds no code link. */
  NoLink: 'no_link',
  /** No earlier map of the repository and branch: this one is the baseline. */
  Baseline: 'baseline',
  /**
   * The lane's pending code proposal lost its base map (deleted): nothing is computed from
   * another map, and that proposal stays as it is rather than being superseded.
   */
  BaseGone: 'base_gone',
  /** Nothing changed that the drift reads. */
  NoDrift: 'no_drift',
  /** `createProposal` dropped every operation (refused, pending or no-op). */
  Empty: 'empty',
  /** `createProposal` refused the batch. */
  Refused: 'refused',
  Stored: 'stored',
} as const
export type DriftOutcome = (typeof DriftOutcome)[keyof typeof DriftOutcome]
