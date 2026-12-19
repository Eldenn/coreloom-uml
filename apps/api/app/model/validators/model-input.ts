import {
  MODEL_ELEMENT_KIND_LIST,
  MODEL_ELEMENT_SHAPES,
  MODEL_ELEMENT_STATUSES,
  MODEL_LIMITS,
  MODEL_RELATION_INTERACTIONS,
} from '@coreloom-uml/uml'
import vine from '@vinejs/vine'
import { MODEL_CODE_LINK_LIMITS } from '#app/model/constants/model'

/*
 * The bounds come from `MODEL_LIMITS` (`@coreloom-uml/uml`), never a second copy. A key is only
 * checked to be a string here: its shape and length are a rule of `checkModel`, so a bad key is
 * answered with the model's problems like any other broken rule. In a `PATCH`, `null` clears an
 * optional field and an omitted field is left as is.
 */

const text = (max: number) => vine.string().trim().maxLength(max)
const optionalText = (max: number) => text(max).nullable().optional()
const elementId = () => vine.number().withoutDecimals().positive()

const labelInput = () => text(MODEL_LIMITS.labelLength).minLength(1)
const tagsInput = () =>
  vine.array(text(MODEL_LIMITS.tagLength).minLength(1)).maxLength(MODEL_LIMITS.tags)
const linksInput = () =>
  vine
    .array(
      vine.object({
        label: text(MODEL_LIMITS.linkLabelLength).optional(),
        url: vine
          .string()
          .trim()
          .maxLength(MODEL_LIMITS.urlLength)
          .url({ protocols: ['http', 'https'], require_protocol: true }),
      }),
    )
    .maxLength(MODEL_LIMITS.links)

export const elementFields = {
  kind: () => vine.enum(MODEL_ELEMENT_KIND_LIST),
  parentId: () => elementId().nullable().optional(),
  label: labelInput,
  description: () => optionalText(MODEL_LIMITS.descriptionLength),
  technology: () => optionalText(MODEL_LIMITS.technologyLength),
  external: () => vine.boolean().optional(),
  shape: () => vine.enum(MODEL_ELEMENT_SHAPES).nullable().optional(),
  status: () => vine.enum(MODEL_ELEMENT_STATUSES).optional(),
  owner: () => optionalText(MODEL_LIMITS.ownerLength),
  tags: () => tagsInput().optional(),
  links: () => linksInput().optional(),
}

/** `POST /projects/:id/model/elements` */
export const createElementInput = vine.create(
  vine.object({
    key: vine.string().trim(),
    kind: elementFields.kind(),
    parentId: elementFields.parentId(),
    label: elementFields.label(),
    description: elementFields.description(),
    technology: elementFields.technology(),
    external: elementFields.external(),
    shape: elementFields.shape(),
    status: elementFields.status(),
    owner: elementFields.owner(),
    tags: elementFields.tags(),
    links: elementFields.links(),
  }),
)

/**
 * `PATCH /projects/:id/model/elements/:elementId`. No `key`: changing a key rewrites the views
 * that show the element, so it is an operation of its own.
 */
export const updateElementInput = vine.create(
  vine.object({
    kind: elementFields.kind().optional(),
    parentId: elementFields.parentId(),
    label: elementFields.label().optional(),
    description: elementFields.description(),
    technology: elementFields.technology(),
    external: elementFields.external(),
    shape: elementFields.shape(),
    status: elementFields.status(),
    owner: elementFields.owner(),
    tags: elementFields.tags(),
    links: elementFields.links(),
  }),
)

/**
 * `PUT /projects/:id/model/elements/:elementId/key`: the element's new key, written into every
 * linked view that names it. Its shape is a rule of the model, checked by the key change (422).
 */
export const updateElementKeyInput = vine.create(
  vine.object({
    key: vine.string().trim(),
  }),
)

/**
 * A relation's label: `null` (what the body parser makes of `''`) and `''` both mean no label,
 * stored as `''`.
 */
export const relationLabel = () =>
  vine.string().trim().maxLength(MODEL_LIMITS.relationLabelLength).nullable()

export const relationFields = {
  technology: () => optionalText(MODEL_LIMITS.technologyLength),
  interaction: () => vine.enum(MODEL_RELATION_INTERACTIONS).nullable().optional(),
}

/** `POST /projects/:id/model/relations`: `label` defaults to `''` (no label). */
export const createRelationInput = vine.create(
  vine.object({
    fromId: elementId(),
    toId: elementId(),
    label: relationLabel().optional(),
    technology: relationFields.technology(),
    interaction: relationFields.interaction(),
  }),
)

/** `PATCH /projects/:id/model/relations/:relationId`: its ends stay, `''` removes the label. */
export const updateRelationInput = vine.create(
  vine.object({
    label: relationLabel().optional(),
    technology: relationFields.technology(),
    interaction: relationFields.interaction(),
  }),
)

/**
 * `PUT /projects/:id/model/elements/:elementId/code-links`: the element's whole set of patterns,
 * at most `MODEL_CODE_LINK_LIMITS.perElement`. Each pattern's shape and length is checked by the
 * service (`codePatternProblem` of `packages/codemap`), which answers which one it refused; an
 * empty one arrives `null` (the body parser's `convertEmptyStringsToNull`) and is refused there too.
 */
export const putCodeLinksInput = vine.create(
  vine.object({
    patterns: vine
      .array(vine.string().trim().nullable())
      .maxLength(MODEL_CODE_LINK_LIMITS.perElement),
  }),
)

/** `GET /projects/:id/model/code-candidates?q=`: a part of a key or a name, any case. */
export const codeCandidatesInput = vine.create(
  vine.object({
    q: vine.string().trim().maxLength(MODEL_CODE_LINK_LIMITS.queryLength).optional(),
  }),
)
