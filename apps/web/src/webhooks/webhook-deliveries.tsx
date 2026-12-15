// One webhook's delivery log, newest first and paginated: what was sent, where it stands, and a
// Resend for a delivery that has settled. The API keeps no body and nothing of the receiver's
// answer, so neither is shown; every value is rendered as plain text.
import { RotateCwIcon } from 'lucide-react'
import * as React from 'react'

import { CopyButton } from '@/components/copy-button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { RelativeTime } from '@/components/ui/relative-time'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import { StatusIndicator } from '@/components/ui/status-indicator'
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { getErrorMessage } from '@/lib/client'
import { useCoreloomI18n } from '@/lib/i18n'
import { useLocale, useT } from '@/lib/locale'
import { jobLaunched } from '@/lib/queue-jobs'
import { webhookSendRefusal } from '@/lib/webhook-errors'
import {
  deliveryTone,
  resendBlock,
  type Webhook,
  WEBHOOK_LIMITS,
  type WebhookDelivery,
} from '@/lib/webhook-status'
import { useResendDelivery, useWebhookDeliveries } from '@/lib/webhooks'

export function WebhookDeliveries({
  projectId,
  webhook,
  page,
  onPage,
  disabledHintId,
}: {
  projectId: number
  webhook: Webhook
  page: number
  onPage: (page: number) => void
  /** The sentence saying why Resend is off while the webhook is disabled. */
  disabledHintId: string
}) {
  const t = useT().webhooks
  const pagination = useCoreloomI18n().messages.pagination
  const deliveries = useWebhookDeliveries(projectId, webhook.id, page)
  const pendingHintId = React.useId()

  if (deliveries.isPending) return <Skeleton className="h-24 w-full" />
  if (deliveries.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.log.loadFailed}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => void deliveries.refetch()}>
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  const { data, meta } = deliveries.data
  if (data.length === 0)
    return <p className="m-0 text-[13px] text-muted-foreground">{t.log.empty}</p>
  return (
    <div className="flex flex-col gap-3">
      <span id={pendingHintId} className="sr-only">
        {t.log.pending(WEBHOOK_LIMITS.inFlightMaxMinutes)}
      </span>
      <Table>
        <TableCaption className="sr-only">{t.log.caption(webhook.url)}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>{t.log.event}</TableHead>
            <TableHead>{t.log.status}</TableHead>
            <TableHead className="text-right">{t.log.attempts}</TableHead>
            <TableHead className="text-right">{t.log.httpStatus}</TableHead>
            <TableHead className="text-right">{t.log.duration}</TableHead>
            <TableHead>{t.log.date}</TableHead>
            <TableHead>{t.log.delivery}</TableHead>
            <TableHead>
              <span className="sr-only">{t.log.actions}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.map((delivery) => (
            <DeliveryRow
              key={delivery.id}
              projectId={projectId}
              webhook={webhook}
              delivery={delivery}
              blockedHintId={webhook.active ? pendingHintId : disabledHintId}
            />
          ))}
        </TableBody>
      </Table>
      {meta.lastPage > 1 && (
        <nav aria-label={pagination.label} className="flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={meta.page <= 1}
            onClick={() => {
              onPage(meta.page - 1)
            }}
          >
            {pagination.previous}
          </Button>
          <span className="text-[13px] text-muted-foreground">
            {t.log.page(meta.page, meta.lastPage)}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={meta.page >= meta.lastPage}
            onClick={() => {
              onPage(meta.page + 1)
            }}
          >
            {pagination.next}
          </Button>
        </nav>
      )}
    </div>
  )
}

function DeliveryRow({
  projectId,
  webhook,
  delivery,
  blockedHintId,
}: {
  projectId: number
  webhook: Webhook
  delivery: WebhookDelivery
  blockedHintId: string
}) {
  const t = useT().webhooks
  const { locale } = useLocale()
  const resend = useResendDelivery(projectId, webhook.id)
  const blocked = resendBlock(webhook, delivery)
  const number = new Intl.NumberFormat(locale)
  const duration = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'millisecond',
    unitDisplay: 'short',
  })
  const createdAt = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(delivery.createdAt))
  const none = <span className="text-muted-foreground">{t.log.none}</span>

  return (
    <TableRow>
      <TableCell>
        <span className="flex flex-col">
          <span>{t.eventNames[delivery.event]}</span>
          <span className="font-mono text-[12px] text-muted-foreground">{delivery.event}</span>
        </span>
      </TableCell>
      <TableCell>
        <span className="flex flex-col gap-0.5">
          <StatusIndicator
            tone={deliveryTone(delivery.status)}
            pulse={delivery.status === 'queued'}
          >
            {t.status[delivery.status]}
          </StatusIndicator>
          {delivery.failure && (
            <span className="max-w-[32ch] text-[12.5px] whitespace-normal text-muted-foreground">
              {t.failure[delivery.failure]}
            </span>
          )}
        </span>
      </TableCell>
      <TableCell className="text-right tabular-nums">{number.format(delivery.attempts)}</TableCell>
      <TableCell className="text-right font-mono tabular-nums">
        {delivery.lastStatusCode ?? none}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {delivery.durationMs === null ? none : duration.format(delivery.durationMs)}
      </TableCell>
      <TableCell>
        <RelativeTime date={delivery.createdAt} />
      </TableCell>
      <TableCell>
        <span className="flex items-center gap-1">
          <code className="font-mono text-[12px]" title={delivery.uuid}>
            {delivery.uuid.slice(0, 8)}
          </code>
          <CopyButton value={delivery.uuid} label={t.log.copyDelivery} />
        </span>
      </TableCell>
      <TableCell className="text-right">
        <Button
          variant="ghost"
          size="sm"
          disabled={blocked !== null || resend.isPending}
          aria-describedby={blocked ? blockedHintId : undefined}
          aria-label={t.log.resendLabel(t.eventNames[delivery.event], createdAt)}
          onClick={() => {
            resend.mutate(delivery.id, {
              onSuccess: () => {
                toast.success(t.log.resent)
                jobLaunched()
              },
              onError: (error) => {
                const refusal = webhookSendRefusal(error)
                toast.error(refusal ? t[refusal] : getErrorMessage(error, t.log.resendFailed))
              },
            })
          }}
        >
          <RotateCwIcon /> {t.log.resend}
        </Button>
      </TableCell>
    </TableRow>
  )
}
