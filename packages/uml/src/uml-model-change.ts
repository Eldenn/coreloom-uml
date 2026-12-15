// A change proposed to a project's architecture model: one operation of a batch that a coding
// agent or the drift computed at a code map sends, and the owner accepts or refuses one by one.
// This file holds the operations (`ModelChange`, its zod schemas and bounds), what makes two of
// them the same proposal (`changeFingerprint`), what one does to a model (`applyChange`, for the
// preview and the checks) and whether it does anything (`isNoOpChange`). A batch as a source sent
// it is judged by `checkProposal` (`uml-model-change-proposal.ts`), the one door; the checks of a
// batch are in `uml-model-change-check.ts`, those of a view operation in
// `uml-model-change-views.ts`, the secret-looking values in `uml-model-change-secrets.ts`.
import { z } from 'zod'
import type { UmlSpec } from './uml.ts'
import {
  type ArchitectureModel,
  MODEL_LIMITS,
  type ModelElement,
  type ModelProblemCode,
  type ModelRelation,
  type ModelRelationRef,
  modelElementSchema,
  modelRelationSchema,
  relationId,
} from './uml-model.ts'
import { linkedKeys } from './uml-model-views.ts'

/** Every bound of a proposal beyond `MODEL_LIMITS`, named once. */
const MODEL_CHANGE_LIMITS = {
  changesPerBatch: 50,
  summary: 300,
  rationale: 500,
  evidence: 10,
  evidencePath: 300,
  /**
   * A code key or a code key pattern: the width of `model_element_code_links.code_key_pattern`,
   * above `CODE_MAP_LIMITS.key` of `packages/codemap`.
   */
  codeKey: 1300,
  /** An id or a line number: a Postgres `integer`. */
  integer: 2_147_483_647,
  /** The problems `checkProposal` reports for a batch the schema refuses, the last one a count. */
  problems: 20,
} as const

/**
 * Every operation. There is none that deletes an element (an agent deprecates one; only the owner
 * deletes, from the element's sheet), changes a key (the owner's operation, which rewrites views)
 * or relabels a relation (the label is part of its identity: remove it and create another).
 */
const MODEL_CHANGE_OPS = [
  'create_element',
  'update_element',
  'deprecate_element',
  'create_relation',
  'update_relation',
  'remove_relation',
  'add_to_view',
  'remove_from_view',
  'link_code',
] as const

/** Who sends a batch: a coding agent (MCP), or the drift computed at a ready code map. */
const MODEL_CHANGE_ORIGINS = ['agent', 'code'] as const

/** The operations an agent can send: a code link comes from the drift only. */
const AGENT_MODEL_CHANGE_OPS = MODEL_CHANGE_OPS.filter(
  (op): op is Exclude<(typeof MODEL_CHANGE_OPS)[number], 'link_code'> => op !== 'link_code',
)

/** The statuses a change can give: `deprecated` only through `deprecate_element`. */
const MODEL_CHANGE_STATUSES = ['current', 'planned'] as const

/** How a code link's pattern matches the code keys of a code map. */
const MODEL_CHANGE_CODE_MATCHES = ['exact', 'prefix'] as const

type ModelChangeOp = (typeof MODEL_CHANGE_OPS)[number]
type ModelChangeOrigin = (typeof MODEL_CHANGE_ORIGINS)[number]

// ── Schemas ─────────────────────────────────────────────────────────────────────────────────────

// Characters a text a stranger sends never holds: one that Postgres cannot store (NUL, a lone
// surrogate) and one that makes the review card read otherwise than the text (a bidirectional
// embedding, override, isolate or mark). A one-line text (a label, a path) holds no control
// character (C0, DEL, C1, whose NEL breaks a line) nor a line or paragraph separator; a paragraph
// (a description, a rationale) keeps its tabs and line breaks.
const BIDI_CONTROLS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/
const LONE_SURROGATE = /\p{Surrogate}/u
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses.
const LINE_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses.
const PARAGRAPH_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/

const isPlain = (text: string, controls: RegExp) =>
  !controls.test(text) && !LONE_SURROGATE.test(text) && !BIDI_CONTROLS.test(text)

/** One line of text: no control character, lone surrogate or bidirectional control. */
const lineText = (max: number) =>
  z
    .string()
    .max(max)
    .refine(
      (text) => isPlain(text, LINE_CONTROLS),
      'No control character, lone surrogate or bidirectional control.',
    )

/** A paragraph: tabs and line breaks allowed, no other control character. */
const paragraphText = (max: number) =>
  z
    .string()
    .max(max)
    .refine(
      (text) => isPlain(text, PARAGRAPH_CONTROLS),
      'No control character but tabs and line breaks, no lone surrogate or bidirectional control.',
    )

/**
 * A path relative to the repository root, as `git ls-files` writes it: `/`-separated, no empty,
 * `.` or `..` segment, no backslash, not absolute (no leading `/`, no drive letter), and plain
 * (`isRepositoryPath` of the API, plus no bidirectional control).
 */
function isRelativePath(path: string): boolean {
  if (!isPlain(path, LINE_CONTROLS)) return false
  if (path.includes('\\') || /^[A-Za-z]:/.test(path)) return false
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

const integer = z.number().int().positive().max(MODEL_CHANGE_LIMITS.integer)

const evidenceSchema = z.strictObject({
  path: z
    .string()
    .min(1)
    .max(MODEL_CHANGE_LIMITS.evidencePath)
    .refine(
      isRelativePath,
      'A relative, normalized path: no "..", ".", empty segment, "\\" or control character.',
    ),
  line: integer.optional(),
  codeKey: lineText(MODEL_CHANGE_LIMITS.codeKey).min(1).optional(),
})

/** What every operation may carry to justify itself: never part of its fingerprint. */
const justification = {
  rationale: paragraphText(MODEL_CHANGE_LIMITS.rationale).optional(),
  evidence: z.array(evidenceSchema).max(MODEL_CHANGE_LIMITS.evidence).optional(),
}

const element = modelElementSchema.shape
const relation = modelRelationSchema.shape
const key = element.key
const status = z.enum(MODEL_CHANGE_STATUSES)
const label = lineText(MODEL_LIMITS.labelLength).min(1)
const description = paragraphText(MODEL_LIMITS.descriptionLength)
const technology = lineText(MODEL_LIMITS.technologyLength)
/**
 * Part of a relation's identity: `calls` and `calls ` would be two relations, so a change sends no
 * space at either end (the model's own rows are not checked here).
 */
const relationLabel = lineText(MODEL_LIMITS.relationLabelLength)
  .refine((text) => text === text.trim(), 'No space at the start or the end of a relation label.')
  .default('')
const viewId = integer

/** At least one of `fields` is sent: an update that names nothing is no change. */
const sendsOneOf =
  (fields: readonly string[]) =>
  (change: Record<string, unknown>): boolean =>
    fields.some((field) => change[field] !== undefined)

/**
 * What `update_element` can change. Never the key (the owner's operation, which rewrites views)
 * nor the kind (a box of another kind is no longer the element in the views that draw it: the
 * owner changes it, from the element's sheet).
 */
const ELEMENT_UPDATE_FIELDS = [
  'parentKey',
  'label',
  'description',
  'technology',
  'external',
  'shape',
  'status',
] as const
const RELATION_UPDATE_FIELDS = ['technology', 'interaction'] as const
/** What a creation sends that an element of the model holds: the kind beside the update's. */
const CREATED_ELEMENT_FIELDS = ['kind', ...ELEMENT_UPDATE_FIELDS] as const

const createElementSchema = z.strictObject({
  op: z.literal('create_element'),
  key,
  kind: element.kind,
  parentKey: key.optional(),
  label,
  description: description.optional(),
  technology: technology.optional(),
  external: element.external,
  shape: element.shape,
  status: status.optional(),
  ...justification,
})

const updateElementSchema = z
  .strictObject({
    op: z.literal('update_element'),
    key,
    /** `null` takes the element out of its parent. */
    parentKey: key.nullable().optional(),
    label: label.optional(),
    description: description.nullable().optional(),
    technology: technology.nullable().optional(),
    external: z.boolean().optional(),
    shape: element.shape.unwrap().nullable().optional(),
    status: status.optional(),
    ...justification,
  })
  .refine(sendsOneOf(ELEMENT_UPDATE_FIELDS), 'Send at least one field to change.')

const deprecateElementSchema = z.strictObject({
  op: z.literal('deprecate_element'),
  key,
  ...justification,
})

const relationTarget = { fromKey: relation.fromKey, toKey: relation.toKey, label: relationLabel }

const createRelationSchema = z.strictObject({
  op: z.literal('create_relation'),
  ...relationTarget,
  technology: technology.optional(),
  interaction: relation.interaction,
  ...justification,
})

const updateRelationSchema = z
  .strictObject({
    op: z.literal('update_relation'),
    ...relationTarget,
    technology: technology.nullable().optional(),
    interaction: relation.interaction.unwrap().nullable().optional(),
    ...justification,
  })
  .refine(sendsOneOf(RELATION_UPDATE_FIELDS), 'Send the technology or the interaction to change.')

const removeRelationSchema = z.strictObject({
  op: z.literal('remove_relation'),
  ...relationTarget,
  ...justification,
})

const addToViewSchema = z.strictObject({
  op: z.literal('add_to_view'),
  viewId,
  key,
  ...justification,
})

const removeFromViewSchema = z.strictObject({
  op: z.literal('remove_from_view'),
  viewId,
  key,
  ...justification,
})

const linkCodeSchema = z.strictObject({
  op: z.literal('link_code'),
  key,
  codeKeyPattern: lineText(MODEL_CHANGE_LIMITS.codeKey).min(1),
  match: z.enum(MODEL_CHANGE_CODE_MATCHES),
  ...justification,
})

const agentOptions = [
  createElementSchema,
  updateElementSchema,
  deprecateElementSchema,
  createRelationSchema,
  updateRelationSchema,
  removeRelationSchema,
  addToViewSchema,
  removeFromViewSchema,
] as const

/** Every operation, as stored and as the drift sends it. */
const modelChangeSchema = z.discriminatedUnion('op', [...agentOptions, linkCodeSchema])

/** The operations a coding agent can send: no `link_code`. */
const agentModelChangeSchema = z.discriminatedUnion('op', [...agentOptions])

/** A batch as one source sends it: a summary and its operations, in the order they were sent. */
function modelChangeBatchSchema(origin: ModelChangeOrigin) {
  return z.strictObject({
    summary: lineText(MODEL_CHANGE_LIMITS.summary).refine(
      (text) => text.trim() !== '',
      'A summary that says something: not empty, not only spaces.',
    ),
    changes: z
      .array(origin === 'agent' ? agentModelChangeSchema : modelChangeSchema)
      .min(1)
      .max(MODEL_CHANGE_LIMITS.changesPerBatch),
  })
}

type ModelChange = z.output<typeof modelChangeSchema>
/** A change as sent, before its defaults (a relation without a label) are filled. */
type ModelChangeInput = z.input<typeof modelChangeSchema>
type ModelChangeOf<Op extends ModelChangeOp> = Extract<ModelChange, { op: Op }>
type ModelChangeEvidence = z.output<typeof evidenceSchema>
type ModelViewChange = ModelChangeOf<'add_to_view' | 'remove_from_view'>
type ModelRelationChange = ModelChangeOf<'create_relation' | 'update_relation' | 'remove_relation'>

// ── Problems ────────────────────────────────────────────────────────────────────────────────────

/** The rules of a batch, beside the model's own (`MODEL_PROBLEM_CODES`). */
const MODEL_CHANGE_PROBLEM_CODES = [
  /** What the batch's schema refuses: a field, a value, an operation that is none. */
  'invalid_change',
  /** No change, or none that does anything. */
  'empty_batch',
  /** More than `MODEL_CHANGE_LIMITS.changesPerBatch` changes. */
  'too_many_changes',
  /** An operation this origin cannot send (an agent and `link_code`). */
  'op_not_allowed',
  /** The same operation twice in a batch (same fingerprint). */
  'duplicate_change',
  /** Changes that each need the other first. */
  'dependency_cycle',
  /** A new key that differs from another only by case. */
  'key_case',
  /** A key that names no element of the model, after the changes before it. */
  'element_missing',
  /** A status sent for a deprecated element: only the owner brings one back. */
  'element_deprecated',
  /** A relation the model does not hold. */
  'relation_missing',
  /** A view id that names no view given to the check. */
  'view_missing',
  /** A view of a kind the operation does not apply to. */
  'view_kind',
  /** A C4 view of a level the element does not belong in. */
  'view_level',
  /** A component view that is not about the component's container. */
  'view_parent',
  /** The view draws a box of that id as another kind. */
  'view_box_kind',
  /** A sequence participant a step still names. */
  'participant_in_use',
  /** A value that looks like a secret: the whole batch is refused. */
  'secret_like',
] as const

type ModelChangeRuleCode = (typeof MODEL_CHANGE_PROBLEM_CODES)[number]
type ModelChangeProblemCode = ModelChangeRuleCode | ModelProblemCode

/** One reason to refuse a batch, with the sentence an agent can act on. */
interface ModelChangeProblem {
  code: ModelChangeProblemCode
  message: string
  /** The position of the change in the batch as sent (0-based); absent for the whole batch. */
  index?: number
  key?: string
  relation?: ModelRelationRef
  viewId?: number
}

/** What an agent reads when a key names nothing: where to find it, or what to send. */
const missingElementMessage = (key: string) =>
  `${key} does not exist in the model: create it in the batch or read it with get_model.`

// ── Fingerprint ─────────────────────────────────────────────────────────────────────────────────

interface ChangeFingerprintOptions {
  /**
   * How an element key is written in the fingerprint. The API names the elements that already
   * exist by id (`e:<id>`), so that a key change by the owner does not lift a refusal.
   */
  keyRef?: (key: string) => string
}

/** The structural values an update sends (never a free text), `null` when it clears one. */
function sentValues<T extends object>(change: T, fields: readonly (keyof T & string)[]) {
  return fields.flatMap((field) =>
    change[field] === undefined ? [] : [[field, change[field] ?? null]],
  )
}

/**
 * The names of the free texts an update sends, sorted, never their values: an update of a
 * description is not the same proposal as one of a technology, whatever either says.
 */
function sentTexts<T extends object>(change: T, fields: readonly (keyof T & string)[]) {
  const names = fields.filter((field) => change[field] !== undefined).sort()
  return names.length ? [['texts', names]] : []
}

const ELEMENT_TEXT_FIELDS = ['label', 'description', 'technology'] as const

/**
 * What makes two changes the same proposal: the operation, its target (an element's key; a
 * relation's ends and label; a view's id), its structural values (a kind, a parent, a status,
 * the external flag, a shape, an interaction, a code pattern) and, for an update, the names of the
 * free texts it sends. Never the value of a free text (a label, a description, a technology) nor
 * the rationale and the evidence: drafting the texts or editing them does not move it, and a
 * change refused once stays refused whatever its texts. Plain JSON, the same for the same change.
 */
function changeFingerprint(change: ModelChange, options: ChangeFingerprintOptions = {}): string {
  const ref = options.keyRef ?? ((k: string) => k)
  const parent = (k: string | null | undefined) => (k == null ? k : ref(k))
  switch (change.op) {
    case 'create_element':
      return JSON.stringify([
        change.op,
        ref(change.key),
        change.kind,
        parent(change.parentKey) ?? null,
        change.status ?? 'current',
        change.external === true,
        change.shape ?? 'box',
      ])
    case 'update_element': {
      const { parentKey, ...rest } = change
      return JSON.stringify([
        change.op,
        ref(change.key),
        ...(parentKey === undefined ? [] : [['parentKey', parent(parentKey)]]),
        ...sentValues(rest, ['status', 'external', 'shape']),
        ...sentTexts(rest, ELEMENT_TEXT_FIELDS),
      ])
    }
    case 'deprecate_element':
      return JSON.stringify([change.op, ref(change.key)])
    case 'create_relation':
    case 'remove_relation':
      return JSON.stringify([
        change.op,
        ref(change.fromKey),
        ref(change.toKey),
        change.label,
        ...(change.op === 'create_relation' ? [change.interaction ?? null] : []),
      ])
    case 'update_relation':
      return JSON.stringify([
        change.op,
        ref(change.fromKey),
        ref(change.toKey),
        change.label,
        ...sentValues(change, ['interaction']),
        ...sentTexts(change, ['technology']),
      ])
    case 'add_to_view':
    case 'remove_from_view':
      return JSON.stringify([change.op, change.viewId, ref(change.key)])
    case 'link_code':
      return JSON.stringify([change.op, ref(change.key), change.codeKeyPattern, change.match])
  }
}

// ── Applying ────────────────────────────────────────────────────────────────────────────────────

/** The relation a relation change targets. */
const targetOf = (change: ModelRelationChange): ModelRelationRef => ({
  fromKey: change.fromKey,
  toKey: change.toKey,
  label: change.label,
})

/** `value` set on `target`, or removed from it when `null`; nothing when `undefined`. */
function assign<T extends object, K extends keyof T>(target: T, field: K, value: T[K] | null) {
  if (value === undefined) return
  if (value === null) delete target[field]
  else target[field] = value
}

function createdElement(change: ModelChangeOf<'create_element'>): ModelElement {
  // Field by field: a change cast from an input that skipped the schema adds nothing of its own
  // (an owner, tags, links stay the owner's).
  const { key, kind, parentKey, label, description, technology, external, shape, status } = change
  return {
    key,
    kind,
    ...(parentKey !== undefined ? { parentKey } : {}),
    label,
    ...(description !== undefined ? { description } : {}),
    ...(technology !== undefined ? { technology } : {}),
    ...(external !== undefined ? { external } : {}),
    ...(shape !== undefined ? { shape } : {}),
    status: status ?? 'current',
    tags: [],
    links: [],
  }
}

function updatedElement(current: ModelElement, change: ModelChangeOf<'update_element'>) {
  const next = { ...current }
  for (const field of ELEMENT_UPDATE_FIELDS) assign(next, field, change[field])
  return next
}

function updatedRelation(current: ModelRelation, change: ModelChangeOf<'update_relation'>) {
  const next = { ...current }
  for (const field of RELATION_UPDATE_FIELDS) assign(next, field, change[field])
  return next
}

function createdRelation(change: ModelChangeOf<'create_relation'>): ModelRelation {
  const { fromKey, toKey, label, technology, interaction } = change
  return {
    fromKey,
    toKey,
    label,
    ...(technology !== undefined ? { technology } : {}),
    ...(interaction !== undefined ? { interaction } : {}),
  }
}

/**
 * The model as it would be after the change, for the preview and the checks. A creation is added
 * at the end (an element `current` unless sent `planned`, with no tags or links: they stay the
 * owner's), an update sets the fields sent (`null` clearing one), a deprecation sets the status;
 * a relation is found by its ends and label. A view or code operation, or a change whose target
 * the model lacks, leaves the model as it is. Never mutates its input; untouched rows are shared.
 * Whether the change is allowed is `checkChangeSet`'s question, not this one's.
 */
function applyChange(model: ArchitectureModel, change: ModelChange): ArchitectureModel {
  const mapElement = (key: string, map: (e: ModelElement) => ModelElement) => ({
    ...model,
    elements: model.elements.map((e) => (e.key === key ? map(e) : e)),
  })
  switch (change.op) {
    case 'create_element':
      return { ...model, elements: [...model.elements, createdElement(change)] }
    case 'update_element':
      return mapElement(change.key, (e) => updatedElement(e, change))
    case 'deprecate_element':
      return mapElement(change.key, (e) => ({ ...e, status: 'deprecated' }))
    case 'create_relation':
      return { ...model, relations: [...model.relations, createdRelation(change)] }
    case 'update_relation': {
      const id = relationId(targetOf(change))
      return {
        ...model,
        relations: model.relations.map((r) =>
          relationId(r) === id ? updatedRelation(r, change) : r,
        ),
      }
    }
    case 'remove_relation': {
      const id = relationId(targetOf(change))
      return { ...model, relations: model.relations.filter((r) => relationId(r) !== id) }
    }
    case 'add_to_view':
    case 'remove_from_view':
    case 'link_code':
      return model
  }
}

// ── No-ops ──────────────────────────────────────────────────────────────────────────────────────

/** An attribute as compared with the model: an empty text is no text, `null` clears. */
function sameValue(field: string, sent: unknown, current: unknown): boolean {
  const normal = (value: unknown) => {
    // The defaults first: a cleared shape is a box, a cleared flag is false.
    if (field === 'external') return value === true
    if (field === 'shape') return value ?? 'box'
    if (value === null || value === '') return undefined
    return value
  }
  return normal(sent) === normal(current)
}

/** Whether every field the change sends (but its target) equals the model's. */
function sendsCurrentValues(change: object, current: object, fields: readonly string[]): boolean {
  const sent = change as Record<string, unknown>
  const now = current as Record<string, unknown>
  return fields.every(
    (field) => sent[field] === undefined || sameValue(field, sent[field], now[field]),
  )
}

/**
 * Whether the change would leave the model (and the views, when given by id) as they are: an
 * update or a creation whose values are the model's (a creation only for a target of the same
 * kind, and comparing the fields it sends), a deprecation of an element already deprecated, an
 * `add_to_view` of an element the view already links, a `remove_from_view` of an element of the
 * model the view does not link. A removed relation the model lacks and a code link are never
 * no-ops; a view operation is not one without its view.
 */
function isNoOpChange(
  model: ArchitectureModel,
  change: ModelChange,
  views?: ReadonlyMap<number, UmlSpec>,
): boolean {
  const key = 'key' in change ? change.key : undefined
  const target = model.elements.find((e) => e.key === key)
  switch (change.op) {
    case 'create_element':
      // The kind is always sent, so a target of another kind is never the same element.
      return target !== undefined && sendsCurrentValues(change, target, CREATED_ELEMENT_FIELDS)
    case 'update_element':
      return target !== undefined && sendsCurrentValues(change, target, ELEMENT_UPDATE_FIELDS)
    case 'deprecate_element':
      return target?.status === 'deprecated'
    case 'create_relation':
    case 'update_relation': {
      const id = relationId(targetOf(change))
      const current = model.relations.find((r) => relationId(r) === id)
      return current !== undefined && sendsCurrentValues(change, current, RELATION_UPDATE_FIELDS)
    }
    case 'remove_relation':
    case 'link_code':
      return false
    case 'add_to_view':
    case 'remove_from_view': {
      const view = views?.get(change.viewId)
      if (!view || !target) return false
      return linkedKeys(view, model).has(change.key) === (change.op === 'add_to_view')
    }
  }
}

export {
  AGENT_MODEL_CHANGE_OPS,
  agentModelChangeSchema,
  applyChange,
  type ChangeFingerprintOptions,
  changeFingerprint,
  isNoOpChange,
  MODEL_CHANGE_CODE_MATCHES,
  MODEL_CHANGE_LIMITS,
  MODEL_CHANGE_OPS,
  MODEL_CHANGE_ORIGINS,
  MODEL_CHANGE_PROBLEM_CODES,
  MODEL_CHANGE_STATUSES,
  type ModelChange,
  type ModelChangeEvidence,
  type ModelChangeInput,
  type ModelChangeOf,
  type ModelChangeOp,
  type ModelChangeOrigin,
  type ModelChangeProblem,
  type ModelChangeProblemCode,
  type ModelChangeRuleCode,
  type ModelRelationChange,
  type ModelViewChange,
  missingElementMessage,
  modelChangeBatchSchema,
  modelChangeSchema,
  targetOf,
}
