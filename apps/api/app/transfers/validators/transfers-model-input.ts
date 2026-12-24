import { MODEL_LIMITS } from '@coreloom-uml/uml'
import vine from '@vinejs/vine'
import { MODEL_CODE_LINK_LIMITS, MODEL_COLUMN_LENGTHS } from '#app/model/constants/model'
import { elementFields, relationFields, relationLabel } from '#app/model/validators/model-input'

/** A reference inside the file: the id the row had where it was exported. */
const refInput = () => vine.number().withoutDecimals().min(1)

/**
 * A project's architecture model in an export file, from the field builders of the model's own
 * routes: its elements, each named by a `ref`, and its relations between them, by `ref` too. A
 * key's shape and the model's rules are checked when it is created (`createModel`), like a route.
 */
export const modelBundle = () =>
  vine.object({
    elements: vine
      .array(
        vine.object({
          ref: refInput(),
          key: vine.string().trim(),
          kind: elementFields.kind(),
          parentRef: refInput().nullable(),
          label: elementFields.label(),
          description: elementFields.description(),
          technology: elementFields.technology(),
          external: elementFields.external(),
          shape: elementFields.shape(),
          status: elementFields.status(),
          owner: elementFields.owner(),
          tags: elementFields.tags(),
          links: elementFields.links(),
          /**
           * The code it stands for, checked by `codeLinksProblem`; absent when there is none, while
           * the code links were off, and in the model a milestone kept.
           */
          codeLinks: vine
            .array(vine.string().maxLength(MODEL_COLUMN_LENGTHS.codeKeyPattern))
            .maxLength(MODEL_CODE_LINK_LIMITS.perElement)
            .optional(),
        }),
      )
      .maxLength(MODEL_LIMITS.elements),
    relations: vine
      .array(
        vine.object({
          fromRef: refInput(),
          toRef: refInput(),
          label: relationLabel().optional(),
          technology: relationFields.technology(),
          interaction: relationFields.interaction(),
        }),
      )
      .maxLength(MODEL_LIMITS.relations),
  })
