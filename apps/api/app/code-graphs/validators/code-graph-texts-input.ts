import { codeTextLine } from '@coreloom-uml/llm'
import vine from '@vinejs/vine'
import { CODE_TEXT_LIMITS, CODE_TEXT_LOCALES } from '#app/code-graphs/constants/code-graph-texts'
import { CODE_MAP_LIMITS } from '#app/code-maps/constants/code-map'
import { llmCallFields } from '#app/llm/validators/llm-input'

const codeKeys = (max: number) =>
  vine
    .array(vine.string().minLength(1).maxLength(CODE_MAP_LIMITS.codeKey))
    .maxLength(max)
    .distinct()
    .optional()

/**
 * `POST /code-maps/:id/graph/texts`: one batch of the graph's module and process keys, written by
 * the provider the browser keeps (its key is the account's, never sent), in `locale`.
 */
export const writeCodeGraphTextsInput = vine.create(
  vine.object({
    ...llmCallFields(),
    locale: vine.enum(CODE_TEXT_LOCALES).optional(),
    modules: codeKeys(CODE_TEXT_LIMITS.modulesPerRequest),
    processes: codeKeys(CODE_TEXT_LIMITS.processesPerRequest),
  }),
)

const text = (max: number) =>
  vine
    .string()
    .trim()
    .minLength(1)
    .maxLength(max)
    .transform((value) => codeTextLine(value, max))
    .optional()

/**
 * `PATCH /code-graph-texts/:id`: the owner's own name or sentence (or both), stored as the model's
 * is (`codeTextLine`): one line, no tag, no control or format character. A text that leaves
 * empty is refused (422), like an empty one.
 */
export const updateCodeGraphTextInput = vine.create(
  vine.object({
    name: text(CODE_TEXT_LIMITS.nameMaxLength),
    sentence: text(CODE_TEXT_LIMITS.sentenceMaxLength),
  }),
)
