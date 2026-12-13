// The shared architecture model of a project: the elements (people, systems, containers,
// components) and relations its C4 views and sequence diagrams show, keyed by a readable `key`
// that is also the element's id in those views. This file holds the types, their zod schemas,
// the kinds registry and the coherence rules (`checkModel`), so the web app and the API say the
// same thing about a model.
import { z } from 'zod'

/** Every bound of the model, named once. The view schema has no length bounds of its own. */
const MODEL_LIMITS = {
  keyLength: 64,
  labelLength: 200,
  descriptionLength: 2000,
  technologyLength: 200,
  ownerLength: 200,
  tags: 32,
  tagLength: 64,
  links: 20,
  linkLabelLength: 200,
  urlLength: 2048,
  relationLabelLength: 500,
  elements: 5000,
  relations: 20000,
} as const

/**
 * The shape of a key: an identifier Mermaid and PlantUML both read and write back unchanged as a
 * C4 element id and as a sequence participant id (no dot, no space, no leading digit).
 */
const MODEL_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/** The kinds an element can be. Adding one: add it here and give it a rule in the registry. */
const MODEL_ELEMENT_KIND_LIST = ['person', 'system', 'container', 'component'] as const
type ModelElementKind = (typeof MODEL_ELEMENT_KIND_LIST)[number]

interface ModelKindRule {
  /** The kinds the parent may be; empty when the kind never has a parent. */
  readonly parentKinds: readonly ModelElementKind[]
  /** Whether an element of this kind must have a parent. */
  readonly parentRequired: boolean
}

type ModelKindRegistry = Readonly<Record<ModelElementKind, ModelKindRule>>

/**
 * What each kind's parent may be. A parent is constrained when present but never required yet:
 * views hold containers drawn without their system today.
 */
const MODEL_ELEMENT_KINDS = {
  person: { parentKinds: [], parentRequired: false },
  system: { parentKinds: [], parentRequired: false },
  container: { parentKinds: ['system'], parentRequired: false },
  component: { parentKinds: ['container'], parentRequired: false },
} as const satisfies ModelKindRegistry

const MODEL_ELEMENT_SHAPES = ['box', 'database', 'queue'] as const
const MODEL_ELEMENT_STATUSES = ['current', 'planned', 'deprecated'] as const
const MODEL_RELATION_INTERACTIONS = ['sync', 'async'] as const

type ModelElementShape = (typeof MODEL_ELEMENT_SHAPES)[number]
type ModelElementStatus = (typeof MODEL_ELEMENT_STATUSES)[number]
type ModelRelationInteraction = (typeof MODEL_RELATION_INTERACTIONS)[number]

/** An external link of an element: its repository, its documentation. */
interface ModelLink {
  label?: string
  url: string
}

interface ModelElement {
  key: string
  kind: ModelElementKind
  /** The system of a container, the container of a component. */
  parentKey?: string
  label: string
  description?: string
  technology?: string
  /** Outside the scope: another team's system, a customer. */
  external?: boolean
  /** Default: box. */
  shape?: ModelElementShape
  status: ModelElementStatus
  /** The team responsible, as free text. */
  owner?: string
  tags: string[]
  links: ModelLink[]
}

/** A relation between two elements; `label` is `''` when it has none. */
interface ModelRelation {
  fromKey: string
  toKey: string
  label: string
  technology?: string
  interaction?: ModelRelationInteraction
}

/** What identifies a relation: no two relations of a model share it. */
type ModelRelationRef = Pick<ModelRelation, 'fromKey' | 'toKey' | 'label'>

interface ArchitectureModel {
  elements: ModelElement[]
  relations: ModelRelation[]
}

const MODEL_PROBLEM_CODES = [
  /** A key that doesn't match `MODEL_KEY_PATTERN` or is too long. */
  'invalid_key',
  /** Two elements with the same key. */
  'duplicate_key',
  /** A value outside its schema or its bounds. */
  'invalid_value',
  /** A parent of a kind the registry doesn't allow for the element's kind. */
  'parent_kind',
  /** An element without the parent its kind requires. */
  'parent_required',
  /** A parent key that names no element of the model. */
  'parent_missing',
  /** An element that is its own ancestor. */
  'parent_cycle',
  /** A relation end that names no element of the model. */
  'relation_end_missing',
  /** Two relations with the same ends and label. */
  'duplicate_relation',
  /** A view draws an element of the model as another kind. */
  'kind_mismatch',
  /** A view newly shows an element of the model with other attributes: the model's are kept. */
  'differs_from_model',
] as const

type ModelProblemCode = (typeof MODEL_PROBLEM_CODES)[number]

interface ModelProblem {
  code: ModelProblemCode
  /** An error blocks a save; a warning is shown. */
  severity: 'error' | 'warning'
  message: string
  /** The element key it is about. */
  key?: string
  /** The relation it is about. */
  relation?: ModelRelationRef
}

// ── Schemas ─────────────────────────────────────────────────────────────────────────────────────

const modelKeySchema = z.string().max(MODEL_LIMITS.keyLength).regex(MODEL_KEY_PATTERN)
const bounded = (max: number) => z.string().max(max)

const modelLinkSchema = z.object({
  label: bounded(MODEL_LIMITS.linkLabelLength).optional(),
  url: z.url({ protocol: /^https?$/ }).max(MODEL_LIMITS.urlLength),
})

const modelElementSchema = z.object({
  key: modelKeySchema,
  kind: z.enum(MODEL_ELEMENT_KIND_LIST),
  parentKey: modelKeySchema.optional(),
  label: bounded(MODEL_LIMITS.labelLength).min(1),
  description: bounded(MODEL_LIMITS.descriptionLength).optional(),
  technology: bounded(MODEL_LIMITS.technologyLength).optional(),
  external: z.boolean().optional(),
  shape: z.enum(MODEL_ELEMENT_SHAPES).optional(),
  status: z.enum(MODEL_ELEMENT_STATUSES),
  owner: bounded(MODEL_LIMITS.ownerLength).optional(),
  tags: z.array(bounded(MODEL_LIMITS.tagLength).min(1)).max(MODEL_LIMITS.tags),
  links: z.array(modelLinkSchema).max(MODEL_LIMITS.links),
}) satisfies z.ZodType<ModelElement>

const modelRelationSchema = z.object({
  fromKey: modelKeySchema,
  toKey: modelKeySchema,
  label: bounded(MODEL_LIMITS.relationLabelLength),
  technology: bounded(MODEL_LIMITS.technologyLength).optional(),
  interaction: z.enum(MODEL_RELATION_INTERACTIONS).optional(),
}) satisfies z.ZodType<ModelRelation>

const architectureModelSchema = z.object({
  elements: z.array(modelElementSchema).max(MODEL_LIMITS.elements),
  relations: z.array(modelRelationSchema).max(MODEL_LIMITS.relations),
}) satisfies z.ZodType<ArchitectureModel>

// ── Helpers ─────────────────────────────────────────────────────────────────────────────────────

/** Whether a view id can be a model key. */
function isModelKey(id: string): boolean {
  return id.length <= MODEL_LIMITS.keyLength && MODEL_KEY_PATTERN.test(id)
}

/** Whether a C4 kind (or any string) is a kind of the model. */
function isModelElementKind(kind: string): kind is ModelElementKind {
  return (MODEL_ELEMENT_KIND_LIST as readonly string[]).includes(kind)
}

/** The identity of a relation as one string, for maps and sets. */
function relationId(ref: ModelRelationRef): string {
  return JSON.stringify([ref.fromKey, ref.toKey, ref.label])
}

function relationRef(r: ModelRelationRef): ModelRelationRef {
  return { fromKey: r.fromKey, toKey: r.toKey, label: r.label }
}

const describeRelation = (r: ModelRelationRef) =>
  `${r.fromKey} -> ${r.toKey}${r.label ? ` "${r.label}"` : ''}`

// ── Coherence ───────────────────────────────────────────────────────────────────────────────────

function schemaProblems(
  issues: readonly z.core.$ZodIssue[],
  target: Pick<ModelProblem, 'key' | 'relation'>,
  what: string,
): ModelProblem[] {
  const out: ModelProblem[] = []
  for (const issue of issues) {
    const path = issue.path.join('.')
    const code = path === 'key' ? 'invalid_key' : 'invalid_value'
    if (code === 'invalid_key' && out.some((p) => p.code === code)) continue
    const message =
      code === 'invalid_key'
        ? `${what}: the key must match ${MODEL_KEY_PATTERN} and have at most ${MODEL_LIMITS.keyLength} characters.`
        : `${what}: ${path ? `${path}: ` : ''}${issue.message}`
    out.push({ code, severity: 'error', message, ...target })
  }
  return out
}

function elementProblems(
  element: ModelElement,
  byKey: ReadonlyMap<string, ModelElement>,
  kinds: ModelKindRegistry,
): ModelProblem[] {
  const what = `Element ${element.key}`
  const at = { key: element.key }
  const parsed = modelElementSchema.safeParse(element)
  const out = parsed.success ? [] : schemaProblems(parsed.error.issues, at, what)
  const rule = kinds[element.kind]
  if (!rule) return out
  if (element.parentKey === undefined) {
    if (rule.parentRequired)
      out.push({
        code: 'parent_required',
        severity: 'error',
        message: `${what}: a ${element.kind} needs a parent (${rule.parentKinds.join(' or ')}).`,
        ...at,
      })
    return out
  }
  const parent = byKey.get(element.parentKey)
  if (!parent)
    out.push({
      code: 'parent_missing',
      severity: 'error',
      message: `${what}: its parent ${element.parentKey} is not in the model.`,
      ...at,
    })
  else if (!rule.parentKinds.includes(parent.kind))
    out.push({
      code: 'parent_kind',
      severity: 'error',
      message: rule.parentKinds.length
        ? `${what}: the parent of a ${element.kind} must be a ${rule.parentKinds.join(' or ')}, not a ${parent.kind}.`
        : `${what}: a ${element.kind} has no parent.`,
      ...at,
    })
  if (isOwnAncestor(element, byKey))
    out.push({
      code: 'parent_cycle',
      severity: 'error',
      message: `${what}: it is its own ancestor.`,
      ...at,
    })
  return out
}

function isOwnAncestor(element: ModelElement, byKey: ReadonlyMap<string, ModelElement>): boolean {
  const seen = new Set<string>()
  let current = element.parentKey
  while (current !== undefined && !seen.has(current)) {
    if (current === element.key) return true
    seen.add(current)
    current = byKey.get(current)?.parentKey
  }
  return false
}

function relationProblems(model: ArchitectureModel, keys: ReadonlySet<string>): ModelProblem[] {
  const out: ModelProblem[] = []
  const seen = new Set<string>()
  for (const relation of model.relations) {
    const ref = relationRef(relation)
    const what = `Relation ${describeRelation(ref)}`
    const at = { relation: ref }
    const parsed = modelRelationSchema.safeParse(relation)
    if (!parsed.success) out.push(...schemaProblems(parsed.error.issues, at, what))
    for (const end of new Set([relation.fromKey, relation.toKey]))
      if (!keys.has(end))
        out.push({
          code: 'relation_end_missing',
          severity: 'error',
          message: `${what}: ${end} is not in the model.`,
          ...at,
        })
    const id = relationId(ref)
    if (seen.has(id))
      out.push({
        code: 'duplicate_relation',
        severity: 'error',
        message: `${what}: the model already holds a relation with these ends and label.`,
        ...at,
      })
    seen.add(id)
  }
  return out
}

/**
 * Every rule the model breaks, one problem each, in a stable order: the model's size, then each
 * element in order, then each relation in order. `kinds` is the registry to check parents against.
 */
function checkModel(
  model: ArchitectureModel,
  kinds: ModelKindRegistry = MODEL_ELEMENT_KINDS,
): ModelProblem[] {
  const out: ModelProblem[] = []
  if (model.elements.length > MODEL_LIMITS.elements)
    out.push({
      code: 'invalid_value',
      severity: 'error',
      message: `The model holds more than ${MODEL_LIMITS.elements} elements.`,
    })
  if (model.relations.length > MODEL_LIMITS.relations)
    out.push({
      code: 'invalid_value',
      severity: 'error',
      message: `The model holds more than ${MODEL_LIMITS.relations} relations.`,
    })
  const byKey = new Map<string, ModelElement>()
  for (const element of model.elements) {
    if (byKey.has(element.key))
      out.push({
        code: 'duplicate_key',
        severity: 'error',
        message: `Element ${element.key}: another element of the model has this key.`,
        key: element.key,
      })
    else byKey.set(element.key, element)
  }
  for (const element of model.elements) out.push(...elementProblems(element, byKey, kinds))
  out.push(...relationProblems(model, new Set(byKey.keys())))
  return out
}

export {
  type ArchitectureModel,
  architectureModelSchema,
  checkModel,
  describeRelation,
  isModelElementKind,
  isModelKey,
  MODEL_ELEMENT_KIND_LIST,
  MODEL_ELEMENT_KINDS,
  MODEL_ELEMENT_SHAPES,
  MODEL_ELEMENT_STATUSES,
  MODEL_KEY_PATTERN,
  MODEL_LIMITS,
  MODEL_PROBLEM_CODES,
  MODEL_RELATION_INTERACTIONS,
  type ModelElement,
  type ModelElementKind,
  type ModelElementShape,
  type ModelElementStatus,
  type ModelKindRegistry,
  type ModelKindRule,
  type ModelLink,
  type ModelProblem,
  type ModelProblemCode,
  type ModelRelation,
  type ModelRelationInteraction,
  type ModelRelationRef,
  modelElementSchema,
  modelLinkSchema,
  modelRelationSchema,
  relationId,
  relationRef,
}
