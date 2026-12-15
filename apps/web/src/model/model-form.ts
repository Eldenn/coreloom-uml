// The forms of the Model tab, as data: an element's values in the form, the zod schema they are
// checked with (the model's own schema from `@coreloom-uml/uml`, with the app's messages), the
// bodies sent to the API, and the key a new element takes from its label. Pure.
import {
  isModelKey,
  MODEL_LIMITS,
  type ModelElementKind,
  modelElementSchema,
  type ModelElementShape,
  type ModelElementStatus,
  type ModelRelationInteraction,
  modelRelationSchema,
} from '@coreloom-uml/uml'
import { z } from 'zod'

/** A select option can't have an empty value. */
export const NONE = 'none'

/** An element as the forms read it (the API's output). */
export interface FormElement {
  id: number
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
  links: { label?: string; url: string }[]
}

export interface ElementValues {
  key: string
  kind: ModelElementKind
  /** An element id, or `NONE`. */
  parent: string
  label: string
  description: string
  technology: string
  status: ModelElementStatus
  external: boolean
  /** A shape, or `NONE` for the default box. */
  shape: string
  owner: string
  tags: string[]
  /** `key` is the link's label, `value` its URL. */
  links: { key: string; value: string }[]
}

/** A new element's values: nothing typed yet. */
function emptyValues(kind: ModelElementKind): ElementValues {
  return {
    key: '',
    kind,
    parent: NONE,
    label: '',
    description: '',
    technology: '',
    status: 'current',
    external: false,
    shape: NONE,
    owner: '',
    tags: [],
    links: [],
  }
}

export function elementValues(
  element?: FormElement,
  kind: ModelElementKind = 'system',
): ElementValues {
  if (!element) return emptyValues(kind)
  return {
    key: element.key,
    kind: element.kind,
    parent: element.parentId === null ? NONE : String(element.parentId),
    label: element.label,
    description: element.description ?? '',
    technology: element.technology ?? '',
    status: element.status,
    external: element.external,
    shape: element.shape ?? NONE,
    owner: element.owner ?? '',
    tags: element.tags,
    links: element.links.map((link) => ({ key: link.label ?? '', value: link.url })),
  }
}

/** `Client → API: places orders`, from the element whose sheet is open (`label`). */
export function relationName(
  label: string,
  relation: { fromId: number; label: string; other: { id: number; label: string } },
  noLabel: string,
): string {
  const outgoing = relation.other.id !== relation.fromId
  const [from, to] = outgoing ? [label, relation.other.label] : [relation.other.label, label]
  return `${from} → ${to}: ${relation.label || noLabel}`
}

/** The links the owner filled in: a row with neither a label nor a URL is left out. */
function filledLinks(links: ElementValues['links']) {
  return links
    .map((link) => ({ label: link.key.trim(), url: link.value.trim() }))
    .filter((link) => link.label !== '' || link.url !== '')
    .map((link) => (link.label === '' ? { url: link.url } : link))
}

const optional = (text: string) => text.trim() || null

/** The fields both a creation and an update send. */
function commonBody(value: ElementValues) {
  return {
    parentId: value.parent === NONE ? null : Number(value.parent),
    label: value.label.trim(),
    description: optional(value.description),
    technology: optional(value.technology),
    status: value.status,
    external: value.external,
    shape: value.shape === NONE ? null : (value.shape as ModelElementShape),
    owner: optional(value.owner),
    tags: value.tags.map((tag) => tag.trim()).filter(Boolean),
    links: filledLinks(value.links),
  }
}

/** `POST /projects/:id/model/elements`; an empty key takes the one suggested from the label. */
export function createElementBody(value: ElementValues, takenKeys: readonly string[]) {
  return {
    key: value.key.trim() || suggestKey(value.label, takenKeys),
    kind: value.kind,
    ...commonBody(value),
  }
}

/** `PATCH /projects/:id/model/elements/:elementId`: never the key, nor the kind (see the sheet). */
export function updateElementBody(value: ElementValues) {
  return commonBody(value)
}

/** Whether a key is already taken, whatever its case (the model refuses both). */
export function keyTaken(key: string, takenKeys: readonly string[]): boolean {
  const folded = key.toLowerCase()
  return takenKeys.some((taken) => taken.toLowerCase() === folded)
}

/**
 * The key a new element takes from its label when none is typed: `Payments API` gives
 * `payments_api`, then `payments_api2` when that is taken. Empty for a label with no letter or digit.
 */
export function suggestKey(label: string, takenKeys: readonly string[]): string {
  const base = label
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  if (base === '') return ''
  const start = /^[0-9]/.test(base) ? `_${base}` : base
  const stem = start.slice(0, MODEL_LIMITS.keyLength - 4)
  const usable = (key: string) => isModelKey(key) && !keyTaken(key, takenKeys)
  if (usable(stem)) return stem
  for (let n = 2; ; n += 1) {
    const candidate = `${stem}${String(n)}`
    if (usable(candidate)) return candidate
  }
}

/** The messages the schemas show; the app passes its own (`messages.ts`). */
export interface ElementFormMessages {
  labelRequired: string
  keyInvalid: string
  keyTaken: string
  tooLong: string
  linksInvalid: string
  tagsInvalid: string
}

const shape = modelElementSchema.shape

/** Whether a text, trimmed (empty meaning absent), passes a field of the model's schema. */
const fits = (schema: z.ZodType, message: string) =>
  z.string().refine((text) => schema.safeParse(text.trim() || undefined).success, message)

/**
 * The element form's schema: the model's own rules (`modelElementSchema`) on each field. `takenKeys`
 * is given for a new element only: its key, when typed, must be a free one.
 */
export function elementFormSchema(t: ElementFormMessages, takenKeys?: readonly string[]) {
  return z.object({
    key: z.string().superRefine((text, context) => {
      const key = text.trim()
      if (takenKeys === undefined || key === '') return
      if (!isModelKey(key)) context.addIssue({ code: 'custom', message: t.keyInvalid })
      else if (keyTaken(key, takenKeys)) context.addIssue({ code: 'custom', message: t.keyTaken })
    }),
    kind: shape.kind,
    parent: z.string(),
    label: z
      .string()
      .refine((text) => text.trim() !== '', t.labelRequired)
      .refine(
        (text) => text.trim() === '' || shape.label.safeParse(text.trim()).success,
        t.tooLong,
      ),
    description: fits(shape.description, t.tooLong),
    technology: fits(shape.technology, t.tooLong),
    status: shape.status,
    external: z.boolean(),
    shape: z.string(),
    owner: fits(shape.owner, t.tooLong),
    tags: z
      .array(z.string())
      .refine(
        (tags) => shape.tags.safeParse(tags.map((tag) => tag.trim()).filter(Boolean)).success,
        t.tagsInvalid,
      ),
    links: z
      .array(z.object({ key: z.string(), value: z.string() }))
      .refine((links) => shape.links.safeParse(filledLinks(links)).success, t.linksInvalid),
  })
}

export type RelationDirection = 'outgoing' | 'incoming'

export interface RelationValues {
  direction: RelationDirection
  /** The element at the other end, as an id; '' while none is picked. */
  other: string
  label: string
  technology: string
  /** An interaction, or `NONE`. */
  interaction: string
}

export const EMPTY_RELATION: RelationValues = {
  direction: 'outgoing',
  other: '',
  label: '',
  technology: '',
  interaction: NONE,
}

export interface RelationFormMessages {
  otherRequired: string
  tooLong: string
}

const relationShape = modelRelationSchema.shape

/** The relation form's schema: the model's own rules (`modelRelationSchema`) on each field. */
export function relationFormSchema(t: RelationFormMessages) {
  return z.object({
    direction: z.enum(['outgoing', 'incoming']),
    other: z.string().min(1, t.otherRequired),
    label: z
      .string()
      .refine((text) => relationShape.label.safeParse(text.trim()).success, t.tooLong),
    technology: fits(relationShape.technology, t.tooLong),
    interaction: z.string(),
  })
}

/** `POST /projects/:id/model/relations`, from the element whose sheet is open. */
export function createRelationBody(elementId: number, value: RelationValues) {
  const other = Number(value.other)
  const outgoing = value.direction === 'outgoing'
  return {
    fromId: outgoing ? elementId : other,
    toId: outgoing ? other : elementId,
    label: value.label.trim(),
    technology: optional(value.technology),
    interaction:
      value.interaction === NONE ? null : (value.interaction as ModelRelationInteraction),
  }
}
