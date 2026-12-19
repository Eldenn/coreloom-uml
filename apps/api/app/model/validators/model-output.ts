import type {
  C4Level,
  ModelElementKind,
  ModelElementShape,
  ModelElementStatus,
  ModelLink,
  ModelRelationInteraction,
  ModelSignalCode,
} from '@coreloom-uml/uml'
import type { DecisionStatus } from '#app/decisions/constants/decision'
import type { DiagramKind } from '#app/diagrams/constants/diagram'
import type {
  ModelCodeLinkErrorCode,
  ModelCodeLinkMatch,
  ModelKeyChangeErrorCode,
} from '#app/model/constants/model'
import type { RequirementPriority } from '#app/requirements/constants/requirement'

/** JSON shape of an element of the model: its database `id` and its `key` both. */
export type ModelElementOutput = {
  id: number
  projectId: number
  key: string
  kind: ModelElementKind
  parentId: number | null
  label: string
  description: string | null
  technology: string | null
  external: boolean
  shape: ModelElementShape | null
  status: ModelElementStatus
  owner: string | null
  tags: string[]
  links: ModelLink[]
  /** Grows on every write of the element; see `modelRevision`. */
  revision: number
  createdAt: string
  updatedAt: string
}

/** JSON shape of a relation of the model; its ends are element ids. */
export type ModelRelationOutput = {
  id: number
  projectId: number
  fromId: number
  toId: number
  label: string
  technology: string | null
  interaction: ModelRelationInteraction | null
  createdAt: string
  updatedAt: string
}

/**
 * Shape returned by `GET /projects/:id/model`: the whole model, not paginated. `modelRevision` is
 * the highest `revision` of its elements (`null` for none): sent back with a save, it tells which
 * elements changed since the model was read. Relations have no revision yet.
 */
export type ModelOutput = {
  modelRevision: number | null
  elements: ModelElementOutput[]
  relations: ModelRelationOutput[]
}

/**
 * Shape returned by `PUT /projects/:id/model/elements/:elementId/key`: the element with its new
 * key, and every view rewritten with its new `version`.
 */
export type ModelKeyChangeOutput = {
  element: ModelElementOutput
  views: { id: number; version: number }[]
}

/** The body of the 409 of a key change: the view that already uses the new key, named. */
export type ModelKeyInUseOutput = {
  error: {
    code: typeof ModelKeyChangeErrorCode.KeyInUse
    message: string
    diagramId: number
  }
}

/** An element as another one's sheet names it. */
export type ModelElementRefOutput = {
  id: number
  key: string
  label: string
  kind: ModelElementKind
}

/** A relation of an element's sheet, with the element at its other end. */
export type ModelSheetRelationOutput = ModelRelationOutput & { other: ModelElementRefOutput }

/** A view of a linked architecture of the project. */
export type ModelViewRefOutput = {
  architectureId: number
  architectureTitle: string
  diagramId: number
  title: string
  kind: DiagramKind
}

/** A view an element's sheet lists: with a C4 view's level, null for another kind of view. */
export type ModelAppearanceOutput = ModelViewRefOutput & {
  /** What a drill-down opens: the view of the level below that draws the element. */
  level: C4Level | null
  /** Whether a C4 view draws the element as one of its boundaries (its inside), not a box. */
  asBoundary: boolean
}

/**
 * Shape returned by `GET /projects/:id/model/elements/:elementId`: the element's sheet. Its
 * relations, parent and children are whole (bounded by `MODEL_LIMITS`); `appearances` are the
 * views that draw it, from `model_view_elements`, at most `MODEL_SHEET_LIMITS.appearances` of
 * `appearanceCount`.
 */
export type ModelElementSheetOutput = {
  element: ModelElementOutput
  parent: ModelElementRefOutput | null
  children: ModelElementRefOutput[]
  outgoing: ModelSheetRelationOutput[]
  incoming: ModelSheetRelationOutput[]
  appearances: ModelAppearanceOutput[]
  appearanceCount: number
  /**
   * With `design-records` on: the decisions that name the element (never a coding agent's still
   * waiting for review), oldest first, with the requirements they serve.
   */
  decisions?: ModelSheetDecisionOutput[]
  /** With `design-records` on: the design review's signals of the model about the element. */
  signals?: ModelSheetSignalOutput[]
}

/** A decision an element's sheet lists. */
export type ModelSheetDecisionOutput = {
  id: number
  title: string
  status: DecisionStatus
  requirements: { id: number; statement: string; priority: RequirementPriority }[]
}

/** A signal of the model about an element, as its sheet shows it (see `modelSignals`). */
export type ModelSheetSignalOutput = {
  kind: ModelSignalCode
  /** The element's label, or the line of the relation it is about. */
  subject: string
  /** The keys it is about: the element, a relation's ends, or the deprecated one then its caller. */
  keys: string[]
}

/** A view an operation rewrites, with the version it is at before. */
export type ModelImpactViewOutput = ModelViewRefOutput & { version: number }

/**
 * Shape returned by `GET /projects/:id/model/elements/:elementId/impact`. `deletion`: the views
 * the element is removed from (`removable: false` when the deletion would be refused there: 409
 * when a step of that sequence still names it, 422 when the rewritten view would fail the schema),
 * its relations, the children that lose their parent and its code links, all deleted with it.
 * `keyChange`: the views a new key is written into.
 */
export type ModelElementImpactOutput = {
  element: ModelElementRefOutput
  deletion: {
    views: (ModelImpactViewOutput & { removable: boolean })[]
    relations: ModelSheetRelationOutput[]
    children: ModelElementRefOutput[]
    codeLinks: { id: number; codeKeyPattern: string; match: ModelCodeLinkMatch }[]
  }
  keyChange: { views: ModelImpactViewOutput[] }
}

/**
 * Shape returned by `GET /projects/:id/model/relations/:relationId/impact`: the views that draw
 * the relation, which its deletion removes it from and a new label relabels it in.
 */
export type ModelRelationImpactOutput = {
  relation: ModelRelationOutput
  views: ModelImpactViewOutput[]
}

/** A view a write of the model rewrote, with its new version. */
export type RewrittenViewOutput = { id: number; version: number }

/** Shape returned by `DELETE …/elements/:elementId` and `DELETE …/relations/:relationId`. */
export type ModelDeletionOutput = { views: RewrittenViewOutput[] }

/** Shape returned by `PATCH …/relations/:relationId`: the views relabelled with it. */
export type ModelRelationUpdateOutput = {
  relation: ModelRelationOutput
  views: RewrittenViewOutput[]
}

/** A route a code link covers: its key and what the map names it (`GET /projects/:id`). */
export type ModelCoveredRouteOutput = { key: string; name: string }

/**
 * What an element's patterns cover in the project's newest ready code map (`codeOwners` of
 * `packages/codemap`): the files and the routes, sorted by key, at most
 * `MODEL_CODE_LINK_LIMITS.listed` each; the counts of every kind covered; and the patterns that
 * name nothing in that map (`missing`: an application, a domain or a file it does not hold).
 */
export type ModelCodeCoverageOutput = {
  codeMapId: number
  files: string[]
  routes: ModelCoveredRouteOutput[]
  counts: {
    files: number
    symbols: number
    routes: number
    tables: number
    externals: number
  }
  missing: string[]
}

/**
 * Shape returned by `GET` and `PUT /projects/:id/model/elements/:elementId/code-links`: the
 * element's patterns, sorted, and what they cover in the newest ready map (`null` while the
 * project has none).
 */
export type ModelCodeLinksOutput = {
  elementId: number
  patterns: string[]
  coverage: ModelCodeCoverageOutput | null
}

/** The 422 of a pattern refused: why, which one (`patterns.<index>`) and a stable `code`. */
export type ModelCodeLinkRefusalOutput = {
  error: { message: string; field: string; code: ModelCodeLinkErrorCode }
}

/** An application or a domain of the newest ready map, offered to link. */
export type ModelCodeCandidateOutput = {
  key: string
  name: string
  kind: 'app' | 'domain'
  /** The element of the project holding this key as a pattern already, if any. */
  heldBy: number | null
}

/**
 * Shape returned by `GET /projects/:id/model/code-candidates?q=`: the newest ready map's
 * applications and domains whose key or name holds `q` (any case), sorted by key, at most
 * `MODEL_CODE_LINK_LIMITS.candidates`; `codeMapId` null and nothing offered without a ready map.
 */
export type ModelCodeCandidatesOutput = {
  codeMapId: number | null
  candidates: ModelCodeCandidateOutput[]
  truncated: boolean
}

/** A link proposed by name (`suggestCodeLinks`), never stored. */
export type ModelCodeLinkSuggestionOutput = {
  elementId: number
  elementKey: string
  codeKey: string
  kind: 'app' | 'domain'
  /** The element's key matched the folder's name, or its label did. */
  reason: 'key' | 'label'
}

/**
 * Shape returned by `GET /projects/:id/model/code-link-suggestions`: for the newest ready map
 * (`codeMapId`, which the web keys the dismissed ones by), at most
 * `MODEL_CODE_LINK_LIMITS.suggestions`, sorted by code key then element key.
 */
export type ModelCodeLinkSuggestionsOutput = {
  codeMapId: number | null
  suggestions: ModelCodeLinkSuggestionOutput[]
  truncated: boolean
}
