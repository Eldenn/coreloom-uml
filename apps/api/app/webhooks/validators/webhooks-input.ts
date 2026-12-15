import vine from '@vinejs/vine'
import { WEBHOOK_LIMITS, WEBHOOK_SUBSCRIBABLE_EVENTS } from '#app/webhooks/constants/webhooks'

/** The URL's length only: its form and its addresses are checked by `checkWebhookUrl` (422). */
const urlInput = () => vine.string().trim().minLength(1).maxLength(WEBHOOK_LIMITS.urlMaxLength)
const eventsInput = () => vine.array(vine.enum(WEBHOOK_SUBSCRIBABLE_EVENTS)).minLength(1).distinct()
const pageInput = () => vine.number().withoutDecimals().min(1)

/** `POST /projects/:id/webhooks` */
export const createWebhookInput = vine.create(
  vine.object({
    url: urlInput(),
    events: eventsInput(),
  }),
)

/** `PATCH /projects/:id/webhooks/:webhookId` — omitted fields are left as they are. */
export const updateWebhookInput = vine.create(
  vine.object({
    url: urlInput().optional(),
    events: eventsInput().optional(),
    /** `true` enables it again and sets its failure counter back to 0. */
    active: vine.boolean().optional(),
  }),
)

/** `GET /projects/:id/webhooks` query params. */
export const listWebhooksInput = vine.create(
  vine.object({
    page: pageInput().optional(),
    perPage: pageInput().optional(),
  }),
)

/** `GET /projects/:id/webhooks/:webhookId/deliveries` query params. */
export const listWebhookDeliveriesInput = vine.create(
  vine.object({
    page: pageInput().optional(),
    perPage: pageInput().optional(),
  }),
)
