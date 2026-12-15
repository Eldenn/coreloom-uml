// The form that adds a webhook or edits one: its URL and the events it is told about. The API
// checks the URL (absolute, HTTPS in production, a public address that resolves) and answers why it
// refused one, which is shown in the dialog, in our words.
import * as React from 'react'
import { z } from 'zod'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useAppForm } from '@/components/ui/form'
import { getErrorMessage } from '@/lib/client'
import { useT } from '@/lib/locale'
import { webhookUrlRefusal } from '@/lib/webhook-errors'
import {
  isUpcomingEvent,
  orderedEvents,
  WEBHOOK_EVENTS,
  WEBHOOK_LIMITS,
  type WebhookSubscribableEvent,
} from '@/lib/webhook-status'
import { type WebhookFields } from '@/lib/webhooks'

/** Every event sent today is ticked for a new webhook; the ones not sent yet are left to choose. */
const DEFAULT_EVENTS = WEBHOOK_EVENTS.filter((event) => !isUpcomingEvent(event))

export function WebhookFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  onCloseAutoFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The webhook being edited; a new one otherwise. */
  initial?: WebhookFields
  /** Saves the fields; a rejection is shown in the dialog, which stays open. */
  onSubmit: (fields: WebhookFields) => Promise<void>
  onCloseAutoFocus?: (event: Event) => void
}) {
  const t = useT().webhooks
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{initial ? t.editTitle : t.createTitle}</DialogTitle>
          {!initial && <DialogDescription>{t.createDescription}</DialogDescription>}
        </DialogHeader>
        {open && (
          <WebhookForm
            initial={initial}
            onSubmit={onSubmit}
            onCancel={() => {
              onOpenChange(false)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function WebhookForm({
  initial,
  onSubmit,
  onCancel,
}: {
  initial?: WebhookFields
  onSubmit: (fields: WebhookFields) => Promise<void>
  onCancel: () => void
}) {
  const t = useT().webhooks
  const [refusal, setRefusal] = React.useState<string | null>(null)
  const form = useAppForm({
    defaultValues: {
      url: initial?.url ?? '',
      events: initial?.events ?? DEFAULT_EVENTS,
    },
    validators: {
      onSubmit: z.object({
        url: z
          .string()
          .trim()
          .min(1, t.urlRequired)
          .max(WEBHOOK_LIMITS.urlMaxLength, t.urlTooLong(WEBHOOK_LIMITS.urlMaxLength))
          .refine((url) => URL.canParse(url), t.urlInvalid),
        events: z.array(z.enum(WEBHOOK_EVENTS)).min(1, t.eventsRequired),
      }),
    },
    onSubmit: async ({ value }) => {
      setRefusal(null)
      try {
        await onSubmit({
          url: value.url.trim(),
          events: orderedEvents(value.events),
        })
      } catch (error) {
        const reason = webhookUrlRefusal(error)
        setRefusal(reason ? t.refused[reason] : getErrorMessage(error, t.saveFailed))
      }
    },
  })

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.AppForm>
        <form.AppField name="url">
          {(field) => (
            <field.TextField
              label={t.url}
              description={t.urlHint}
              type="url"
              inputMode="url"
              placeholder="https://"
              autoComplete="off"
              spellCheck={false}
              maxLength={WEBHOOK_LIMITS.urlMaxLength}
            />
          )}
        </form.AppField>
        <form.AppField name="events">
          {(field) => (
            <field.CheckboxGroupField
              label={t.events}
              description={t.eventsHint}
              options={WEBHOOK_EVENTS.map((event) => ({
                value: event,
                label: <EventOption event={event} />,
              }))}
            />
          )}
        </form.AppField>
        {refusal && (
          <Alert variant="destructive">
            <AlertDescription>{refusal}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t.cancel}
          </Button>
          <form.SubmitButton>{initial ? t.save : t.create}</form.SubmitButton>
        </DialogFooter>
      </form.AppForm>
    </form>
  )
}

/** An event's name in words, its identifier, and whether anything sends it yet. */
function EventOption({ event }: { event: WebhookSubscribableEvent }) {
  const t = useT().webhooks
  const upcoming = isUpcomingEvent(event)
  return (
    <span className="flex flex-col gap-0.5">
      <span className="flex flex-wrap items-center gap-2">
        {t.eventNames[event]}
        {upcoming && <Badge variant="outline">{t.upcomingBadge}</Badge>}
      </span>
      <span className="font-mono text-[12px] font-normal text-muted-foreground">{event}</span>
      {upcoming && (
        <span className="text-[12.5px] font-normal text-muted-foreground">{t.upcoming}</span>
      )}
    </span>
  )
}
