// Project settings, « Webhooks » (behind `architecture-agents`): the URLs this project's events
// are sent to, at most five, each with its events, a Test (a ping), its delivery log and a signing
// secret that is shown once, after it is made, and can only be regenerated.
import { ChevronDownIcon, MoreHorizontalIcon, PlusIcon, SendIcon } from 'lucide-react'
import * as React from 'react'

import { SettingsSection } from '@/components/settings-section'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { DescriptionList } from '@/components/ui/description-list'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { StatusIndicator, type StatusTone } from '@/components/ui/status-indicator'
import { Switch } from '@/components/ui/switch'
import { getErrorMessage } from '@/lib/client'
import { useT } from '@/lib/locale'
import { jobLaunched } from '@/lib/queue-jobs'
import { webhookSendRefusal } from '@/lib/webhook-errors'
import {
  canAddWebhook,
  orderedEvents,
  type Webhook,
  WEBHOOK_LIMITS,
  type WebhookState,
  webhookState,
} from '@/lib/webhook-status'
import {
  useCreateWebhook,
  useDeleteWebhook,
  usePingWebhook,
  useRegenerateWebhookSecret,
  useUpdateWebhook,
  useWebhooks,
} from '@/lib/webhooks'
import type { Messages } from '@/messages'
import { WebhookDeliveries } from '@/webhooks/webhook-deliveries'
import { WebhookFormDialog } from '@/webhooks/webhook-form-dialog'
import { type ShownSecret, WebhookSecretDialog } from '@/webhooks/webhook-secret-dialog'

const STATE_TONES: Record<WebhookState, StatusTone> = {
  active: 'success',
  failing: 'warning',
  auto_disabled: 'danger',
  disabled: 'neutral',
}

/** An endpoint's state in words: never shown by its colour alone. */
function stateLabel(t: Messages['webhooks'], webhook: Webhook): string {
  const state = webhookState(webhook)
  if (state === 'failing') return t.state.failing(webhook.consecutiveFailures)
  if (state === 'auto_disabled') return t.state.auto_disabled(WEBHOOK_LIMITS.disableAfterFailures)
  return t.state[state]
}

/** Shows a secret once; focus goes back to `returnTo` when its dialog closes. */
type Reveal = (secret: ShownSecret, returnTo: HTMLElement | null) => void

/**
 * Moves focus by hand once a dialog closes (its opener may be gone, or a menu item), unless the
 * secret's dialog has just opened and holds it.
 */
function focusAfterClose(event: Event, target: HTMLElement | null, secretShown: boolean) {
  event.preventDefault()
  if (!secretShown) target?.focus()
}

export function WebhooksSection({ projectId }: { projectId: number }) {
  const t = useT().webhooks
  const webhooks = useWebhooks(projectId)
  const count = webhooks.data?.length ?? 0
  return (
    <SettingsSection
      title={t.title}
      description={t.description}
      footer={
        webhooks.isSuccess &&
        `${t.count(count, WEBHOOK_LIMITS.perProject)} · ${t.retention(WEBHOOK_LIMITS.retentionDays)}`
      }
    >
      <WebhooksBody projectId={projectId} webhooks={webhooks} />
    </SettingsSection>
  )
}

function WebhooksBody({
  projectId,
  webhooks,
}: {
  projectId: number
  webhooks: ReturnType<typeof useWebhooks>
}) {
  const t = useT().webhooks
  const create = useCreateWebhook(projectId)
  const [creating, setCreating] = React.useState(false)
  const [secret, setSecret] = React.useState<ShownSecret | null>(null)
  const addRef = React.useRef<HTMLButtonElement>(null)
  const returnTo = React.useRef<HTMLElement | null>(null)
  const limitId = React.useId()
  const reveal: Reveal = (shown, target) => {
    returnTo.current = target
    setSecret(shown)
  }

  if (webhooks.isPending) return <Skeleton className="h-32 w-full" />
  if (webhooks.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>{getErrorMessage(webhooks.error, t.loadFailed)}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => void webhooks.refetch()}>
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )

  const list = webhooks.data
  const canAdd = canAddWebhook(list.length)
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          ref={addRef}
          variant="outline"
          disabled={!canAdd}
          aria-describedby={canAdd ? undefined : limitId}
          onClick={() => {
            setCreating(true)
          }}
        >
          <PlusIcon /> {t.add}
        </Button>
        {!canAdd && (
          <p id={limitId} className="m-0 text-[13px] text-muted-foreground">
            {t.limitReached(WEBHOOK_LIMITS.perProject)}
          </p>
        )}
      </div>
      {list.length === 0 ? (
        <Empty className="border py-6">
          <EmptyHeader>
            <EmptyTitle>{t.emptyTitle}</EmptyTitle>
            <EmptyDescription>{t.emptyText}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {list.map((webhook) => (
            <WebhookItem
              key={webhook.id}
              projectId={projectId}
              webhook={webhook}
              reveal={reveal}
              secretShown={secret !== null}
              onDeleted={() => addRef.current?.focus()}
            />
          ))}
        </ul>
      )}
      <ReceiverHelp />
      <WebhookFormDialog
        open={creating}
        onOpenChange={setCreating}
        onCloseAutoFocus={(event) => {
          focusAfterClose(event, addRef.current, secret !== null)
        }}
        onSubmit={async (fields) => {
          await create.mutateAsync({
            ...fields,
            reveal: (value) => {
              reveal({ value, reason: 'created' }, addRef.current)
            },
          })
          setCreating(false)
        }}
      />
      <WebhookSecretDialog
        secret={secret}
        onClose={() => {
          setSecret(null)
        }}
        onCloseAutoFocus={(event) => {
          focusAfterClose(event, returnTo.current, false)
          returnTo.current = null
        }}
      />
    </>
  )
}

type RowDialog = 'edit' | 'regenerate' | 'delete' | null

function WebhookItem({
  projectId,
  webhook,
  reveal,
  secretShown,
  onDeleted,
}: {
  projectId: number
  webhook: Webhook
  reveal: Reveal
  secretShown: boolean
  onDeleted: () => void
}) {
  const t = useT().webhooks
  const ping = usePingWebhook(projectId)
  const [dialog, setDialog] = React.useState<RowDialog>(null)
  const [logOpen, setLogOpen] = React.useState(false)
  const [page, setPage] = React.useState(1)
  const menuRef = React.useRef<HTMLButtonElement>(null)
  const urlId = React.useId()
  const disabledHintId = React.useId()

  return (
    <li
      aria-labelledby={urlId}
      className="flex flex-col gap-3 rounded-md border border-border bg-background p-4"
    >
      <WebhookSummary
        projectId={projectId}
        webhook={webhook}
        urlId={urlId}
        disabledHintId={disabledHintId}
      />
      {!webhook.active && (
        <p id={disabledHintId} className="m-0 text-[13px] text-muted-foreground">
          {t.disabledHint} {t.enabledHint}
        </p>
      )}
      <Collapsible open={logOpen} onOpenChange={setLogOpen} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!webhook.active || ping.isPending}
            aria-describedby={webhook.active ? undefined : disabledHintId}
            aria-label={t.testLabel(webhook.url)}
            onClick={() => {
              ping.mutate(webhook.id, {
                onSuccess: () => {
                  toast.success(t.testSent)
                  setPage(1)
                  setLogOpen(true)
                  jobLaunched()
                },
                onError: (error) => {
                  const refusal = webhookSendRefusal(error)
                  toast.error(refusal ? t[refusal] : getErrorMessage(error, t.testFailed))
                },
              })
            }}
          >
            {ping.isPending ? <Spinner className="text-current" /> : <SendIcon />} {t.test}
          </Button>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="group">
              {t.log.toggle}
              <ChevronDownIcon className="transition-transform duration-fast group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
            </Button>
          </CollapsibleTrigger>
          <WebhookMenu url={webhook.url} menuRef={menuRef} onPick={setDialog} />
        </div>
        <CollapsibleContent>
          <WebhookDeliveries
            projectId={projectId}
            webhook={webhook}
            page={page}
            onPage={setPage}
            disabledHintId={disabledHintId}
          />
        </CollapsibleContent>
      </Collapsible>
      <WebhookDialogs
        projectId={projectId}
        webhook={webhook}
        dialog={dialog}
        onDialog={setDialog}
        returnFocus={(event) => {
          focusAfterClose(event, menuRef.current, secretShown)
        }}
        onRegenerated={(value) => {
          reveal({ value, reason: 'regenerated' }, menuRef.current)
        }}
        onDeleted={onDeleted}
      />
    </li>
  )
}

/** The URL, its state in words, its events and the switch that turns it on and off. */
function WebhookSummary({
  projectId,
  webhook,
  urlId,
  disabledHintId,
}: {
  projectId: number
  webhook: Webhook
  urlId: string
  disabledHintId: string
}) {
  const t = useT().webhooks
  const update = useUpdateWebhook(projectId)
  const switchId = React.useId()
  const labelId = React.useId()
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span id={urlId} className="font-mono text-[13px] break-all text-foreground">
          {webhook.url}
        </span>
        <StatusIndicator tone={STATE_TONES[webhookState(webhook)]}>
          {stateLabel(t, webhook)}
        </StatusIndicator>
        <ul aria-label={t.events} className="m-0 flex list-none flex-wrap gap-1.5 p-0">
          {orderedEvents(webhook.events).map((event) => (
            <li key={event}>
              <Badge variant="secondary" title={t.eventNames[event]}>
                {event}
              </Badge>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex items-center gap-2">
        <label id={labelId} htmlFor={switchId} className="text-[13px] text-muted-foreground">
          {t.enabledLabel}
        </label>
        <Switch
          id={switchId}
          // "Enabled" and the URL: every row has a switch, each must be told apart.
          aria-labelledby={`${labelId} ${urlId}`}
          aria-describedby={webhook.active ? undefined : disabledHintId}
          checked={webhook.active}
          disabled={update.isPending}
          onCheckedChange={(active) => {
            update.mutate(
              { webhookId: webhook.id, active },
              {
                onSuccess: () => toast.success(active ? t.enabled : t.disabled),
                onError: (error) => toast.error(getErrorMessage(error, t.toggleFailed)),
              },
            )
          }}
        />
      </div>
    </div>
  )
}

function WebhookMenu({
  url,
  menuRef,
  onPick,
}: {
  url: string
  menuRef: React.RefObject<HTMLButtonElement | null>
  onPick: (dialog: RowDialog) => void
}) {
  const t = useT().webhooks
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={menuRef} variant="ghost" size="icon-sm" aria-label={t.more(url)}>
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onSelect={() => {
            onPick('edit')
          }}
        >
          {t.edit}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            onPick('regenerate')
          }}
        >
          {t.regenerate}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => {
            onPick('delete')
          }}
        >
          {t.delete}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The row's dialogs: edit, regenerate the secret, delete. */
function WebhookDialogs({
  projectId,
  webhook,
  dialog,
  onDialog,
  returnFocus,
  onRegenerated,
  onDeleted,
}: {
  projectId: number
  webhook: Webhook
  dialog: RowDialog
  onDialog: (dialog: RowDialog) => void
  returnFocus: (event: Event) => void
  onRegenerated: (secret: string) => void
  onDeleted: () => void
}) {
  const t = useT().webhooks
  const update = useUpdateWebhook(projectId)
  const close = (open: boolean) => {
    if (!open) onDialog(null)
  }
  return (
    <>
      <WebhookFormDialog
        open={dialog === 'edit'}
        onOpenChange={close}
        initial={{ url: webhook.url, events: webhook.events }}
        onCloseAutoFocus={returnFocus}
        onSubmit={async (fields) => {
          await update.mutateAsync({ webhookId: webhook.id, ...fields })
          onDialog(null)
          toast.success(t.saved)
        }}
      />
      <RegenerateSecretDialog
        open={dialog === 'regenerate'}
        onOpenChange={close}
        projectId={projectId}
        webhookId={webhook.id}
        onCloseAutoFocus={returnFocus}
        reveal={onRegenerated}
      />
      <DeleteWebhookDialog
        open={dialog === 'delete'}
        onOpenChange={close}
        projectId={projectId}
        webhook={webhook}
        onCloseAutoFocus={returnFocus}
        onDeleted={onDeleted}
      />
    </>
  )
}

interface ConfirmProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: number
  onCloseAutoFocus: (event: Event) => void
}

/** Says that the current secret stops working before a new one replaces it. */
function RegenerateSecretDialog({
  open,
  onOpenChange,
  projectId,
  webhookId,
  onCloseAutoFocus,
  reveal,
}: ConfirmProps & { webhookId: number; reveal: (secret: string) => void }) {
  const t = useT().webhooks
  const regenerate = useRegenerateWebhookSecret(projectId)
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t.regenerateTitle}</AlertDialogTitle>
          <AlertDialogDescription>{t.regenerateText}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={regenerate.isPending}
            onClick={(event) => {
              // Stays open until the new secret is there, so a failure is seen where it happened.
              event.preventDefault()
              regenerate.mutate(
                { webhookId, reveal },
                {
                  onSuccess: () => {
                    onOpenChange(false)
                  },
                  onError: (error) => toast.error(getErrorMessage(error, t.regenerateFailed)),
                },
              )
            }}
          >
            {regenerate.isPending && <Spinner className="text-current" />}
            {t.regenerateConfirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function DeleteWebhookDialog({
  open,
  onOpenChange,
  projectId,
  webhook,
  onCloseAutoFocus,
  onDeleted,
}: ConfirmProps & { webhook: Webhook; onDeleted: () => void }) {
  const t = useT().webhooks
  const remove = useDeleteWebhook(projectId)
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          // Once deleted, the row and its menu are gone: the section's Add button takes focus.
          if (remove.isSuccess) {
            event.preventDefault()
            onDeleted()
          } else onCloseAutoFocus(event)
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t.deleteTitle}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">
            {t.deleteText(webhook.url)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending}
            onClick={(event) => {
              event.preventDefault()
              // The promise, not `mutate`'s callbacks: the row unmounts as soon as the list is read
              // again, and those callbacks would never run.
              remove.mutateAsync(webhook.id).then(
                () => {
                  toast.success(t.deleted)
                  onOpenChange(false)
                },
                (error: unknown) => toast.error(getErrorMessage(error, t.deleteFailed)),
              )
            }}
          >
            {remove.isPending && <Spinner className="text-current" />}
            {t.delete}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** What a receiving tool gets and how it checks a delivery's signature. */
function ReceiverHelp() {
  const t = useT().webhooks.receiver
  return (
    <Collapsible className="flex flex-col gap-3">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="group w-fit">
          {t.title}
          <ChevronDownIcon className="transition-transform duration-fast group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-3">
        <p className="m-0 text-[13px] text-muted-foreground">{t.text}</p>
        <DescriptionList
          layout="inline"
          items={[
            { term: <code>{t.signature}</code>, value: <code>{t.signatureValue}</code> },
            { term: <code>{t.event}</code>, value: t.eventValue },
            { term: <code>{t.delivery}</code>, value: t.deliveryValue },
            { term: <code>{t.timestamp}</code>, value: t.timestampValue },
          ]}
        />
        <p className="m-0 text-[13px] text-muted-foreground">{t.answer}</p>
      </CollapsibleContent>
    </Collapsible>
  )
}
