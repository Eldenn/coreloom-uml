import { MODEL_LIMITS } from '@coreloom-uml/uml'
import vine from '@vinejs/vine'
import { ADOPTION_ACTIONS, ADOPTION_LIMITS } from '#app/model/constants/adoption'

/**
 * `POST /projects/:id/model/adoption/items`: one item at a time. `key` is the id as the views draw
 * it (any text: an id that is not a model key can be renamed), so it is not trimmed. `diagramId`
 * names the view a `create` takes the element from or a `link` aligns, and the view a `rename`
 * rewrites; `to` is the new id of a `rename`. Which of them an action needs is checked by the
 * service (422 `missing_field`).
 */
export const adoptionItemInput = vine.create(
  vine.object({
    action: vine.enum(ADOPTION_ACTIONS),
    key: vine.string().minLength(1).maxLength(ADOPTION_LIMITS.idLength),
    diagramId: vine.number().withoutDecimals().positive().optional(),
    to: vine.string().trim().minLength(1).maxLength(MODEL_LIMITS.keyLength).optional(),
  }),
)
