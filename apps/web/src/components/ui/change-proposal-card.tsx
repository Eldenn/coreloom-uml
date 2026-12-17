'use client'

// Coreloom UI — ChangeProposalCard. One proposal to change something people own (a model, a
// config, a catalogue), made of operations reviewed one by one: each says its type and target,
// shows what changes (a slot, for FieldDiff), why, and the evidence as path:line places, with
// Accept / Refuse / Edit. An operation waiting for another one is blocked, with the reason in
// words; settled ones say accepted, refused, stale or failed, and a refused one can be proposed
// again. Data in, events out: the app saves each decision and hands the new statuses back. All
// text is shown as plain text, its direction controls kept inside it.
import {
  BanIcon,
  CheckIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleXIcon,
  HistoryIcon,
  Loader2Icon,
  LockIcon,
  type LucideIcon,
  PencilIcon,
  RotateCcwIcon,
  XIcon,
} from 'lucide-react'
import * as React from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  type ChangeEvidence,
  type ChangeOperation,
  type ChangeOperationHandler,
  type ChangeOperationState,
  changeOperationState,
  type ChangeOperationStatus,
  type ChangeProposalCardProps,
  isPending,
  type OperationAction,
  operationActions,
  useAnnouncement,
  useDecisions,
} from '@/components/ui/change-proposal-card-model'
import { balanceBidi, isolateBidi } from '@/lib/bidi'
import { useCoreloomI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const STATE_BADGE: Record<
  ChangeOperationState,
  { variant: 'outline' | 'warning' | 'success' | 'secondary' | 'destructive'; icon: LucideIcon }
> = {
  pending: { variant: 'outline', icon: CircleDashedIcon },
  blocked: { variant: 'warning', icon: LockIcon },
  accepted: { variant: 'success', icon: CircleCheckIcon },
  refused: { variant: 'secondary', icon: BanIcon },
  stale: { variant: 'warning', icon: HistoryIcon },
  failed: { variant: 'destructive', icon: CircleXIcon },
}

const NOTICE_TONE: Record<ChangeOperationState, string> = {
  pending: 'text-fg-secondary',
  blocked: 'text-warning',
  accepted: 'text-fg-secondary',
  refused: 'text-fg-secondary',
  stale: 'text-warning',
  failed: 'text-destructive',
}

const ACTION_BUTTON: Record<OperationAction, { icon: LucideIcon; variant: 'ghost' | 'outline' }> = {
  refuse: { icon: XIcon, variant: 'ghost' },
  edit: { icon: PencilIcon, variant: 'ghost' },
  accept: { icon: CheckIcon, variant: 'outline' },
  propose: { icon: RotateCcwIcon, variant: 'outline' },
}

const LABEL =
  'font-mono text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase'

/**
 * "src/orders/service.ts:42", read left to right. The path is isolated on its own: balancing its
 * direction controls is not enough, since the digits after a right-to-left run would still be
 * drawn inside it ("9:order_store.ts" for "order_store.ts:9").
 */
function EvidencePlace({ evidence }: { evidence: ChangeEvidence }) {
  return (
    <bdi dir="ltr">
      <Plain>{evidence.path}</Plain>
      {evidence.line === undefined ? null : `:${String(evidence.line)}`}
    </bdi>
  )
}

/** The link to follow, or null: only http and https, so content can't run a script. */
function safeHref(href: string | undefined): string | null {
  if (!href) return null
  try {
    const url = new URL(href)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** Text from the app, isolated: its direction controls can't reorder what is around it. */
function Plain({ children }: { children: string }) {
  return <bdi>{balanceBidi(children)}</bdi>
}

function StateBadge({ state }: { state: ChangeOperationState }) {
  const t = useCoreloomI18n().messages.changeProposal
  const { variant, icon: Icon } = STATE_BADGE[state]
  return (
    <Badge variant={variant} data-slot="change-operation-status">
      <Icon aria-hidden />
      {t.status[state]}
    </Badge>
  )
}

/** The sentence under the status: what blocks it, why it is stale or failed, or the app's reason. */
function OperationNotice({
  id,
  operation,
  state,
}: {
  id: string
  operation: ChangeOperation
  state: ChangeOperationState
}) {
  const { locale, messages } = useCoreloomI18n()
  const t = messages.changeProposal
  let text: string | undefined
  switch (state) {
    case 'blocked': {
      // Each name is isolated inside the locale's sentence, so none can turn the sentence round.
      const names = (operation.blockedBy ?? []).map(isolateBidi)
      const list = new Intl.ListFormat(locale, { type: 'conjunction' }).format(names)
      text = t.blockedBy(list, names.length)
      break
    }
    case 'stale':
      text = operation.reason ?? t.staleReason
      break
    case 'failed':
      text = operation.reason ?? t.failedReason
      break
    default:
      text = operation.reason
  }
  if (!text) return null
  return (
    <p
      id={id}
      data-slot="change-operation-notice"
      className={cn(
        'flex items-start gap-1.5 text-[12.5px] leading-5 break-words',
        NOTICE_TONE[state],
      )}
    >
      {state === 'blocked' && <LockIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />}
      <span className="min-w-0">{state === 'blocked' ? text : <Plain>{text}</Plain>}</span>
    </p>
  )
}

function EvidenceList({ evidence }: { evidence: readonly ChangeEvidence[] }) {
  const t = useCoreloomI18n().messages.changeProposal
  return (
    <div className="flex flex-col gap-1.5">
      <p className={LABEL}>{t.evidence}</p>
      <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0">
        {evidence.map((item, i) => {
          const place = <EvidencePlace evidence={item} />
          const href = safeHref(item.href)
          return (
            // eslint-disable-next-line @eslint-react/no-array-index-key -- the same place may be cited twice
            <li key={i} className="min-w-0 font-mono text-[12px] leading-5 break-all">
              {href ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="rounded-sm text-primary-text underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring"
                >
                  {place}
                  <span className="sr-only"> {t.newTab}</span>
                </a>
              ) : (
                <span className="text-fg-secondary">{place}</span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function BusyIcon() {
  return (
    <Loader2Icon
      aria-hidden
      className="animate-spin motion-reduce:animate-[spin_1.5s_linear_infinite]"
    />
  )
}

interface OperationActionsProps {
  operation: ChangeOperation
  actions: readonly OperationAction[]
  blocked: boolean
  /** The pressed button while the app saves; every button is off meanwhile. */
  busy: OperationAction | null
  locked: boolean
  /** The id of the operation's notice, when it has one: the buttons' description. */
  describedBy: string | undefined
  act: (operation: ChangeOperation, action: OperationAction) => void
}

function OperationActions({
  operation,
  actions,
  blocked,
  busy,
  locked,
  describedBy,
  act,
}: OperationActionsProps) {
  const t = useCoreloomI18n().messages.changeProposal
  if (actions.length === 0) return null
  const text = { refuse: t.refuse, edit: t.edit, accept: t.accept, propose: t.proposeAgain }
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {actions.map((action) => {
        const { icon: Icon, variant } = ACTION_BUTTON[action]
        return (
          <Button
            key={action}
            type="button"
            variant={variant}
            size="sm"
            data-action={action}
            disabled={locked || (action === 'accept' && blocked)}
            // The target in the name: a screen reader's list of buttons tells them apart.
            aria-label={t.actionLabel(text[action], balanceBidi(operation.target))}
            aria-describedby={describedBy}
            onClick={() => {
              act(operation, action)
            }}
          >
            {busy === action ? <BusyIcon /> : <Icon aria-hidden />}
            {text[action]}
          </Button>
        )
      })}
    </div>
  )
}

interface OperationItemProps {
  operation: ChangeOperation
  busy: OperationAction | null
  locked: boolean
  handlers: Pick<ChangeProposalCardProps, 'onAccept' | 'onRefuse' | 'onEdit' | 'onProposeAgain'>
  act: (operation: ChangeOperation, action: OperationAction) => void
}

function OperationItem({ operation, busy, locked, handlers, act }: OperationItemProps) {
  const t = useCoreloomI18n().messages.changeProposal
  const noticeId = React.useId()
  const state = changeOperationState(operation)
  const evidence = operation.evidence ?? []
  // A notice is rendered for blocked, stale and failed, and for any reason the app gives.
  const hasNotice =
    state === 'blocked' || state === 'stale' || state === 'failed' || !!operation.reason
  return (
    <li
      data-slot="change-operation"
      data-state={state}
      data-id={operation.id}
      aria-busy={busy ? true : undefined}
      className="flex min-w-0 flex-col gap-3 py-4 first:pt-0 last:pb-0"
    >
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <p className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Badge
            variant="outline"
            className="h-auto max-w-full text-left break-words whitespace-normal"
          >
            <Plain>{operation.type}</Plain>
          </Badge>
          <span
            data-slot="change-operation-target"
            className="min-w-0 text-[13px] font-semibold break-words text-foreground"
          >
            <Plain>{operation.target}</Plain>
          </span>
        </p>
        <StateBadge state={state} />
      </div>
      <OperationNotice id={noticeId} operation={operation} state={state} />
      {operation.diff}
      {operation.preview}
      {operation.rationale && (
        <div className="flex flex-col gap-1">
          <p className={LABEL}>{t.rationale}</p>
          <p
            dir="auto"
            className="text-[13px] leading-5 break-words whitespace-pre-line text-fg-secondary"
          >
            {balanceBidi(operation.rationale)}
          </p>
        </div>
      )}
      {evidence.length > 0 && <EvidenceList evidence={evidence} />}
      <OperationActions
        operation={operation}
        actions={operationActions(operation, handlers)}
        blocked={state === 'blocked'}
        busy={busy}
        locked={locked}
        describedBy={hasNotice ? noticeId : undefined}
        act={act}
      />
    </li>
  )
}

function formatDate(date: Date | string | number | undefined, locale: string) {
  if (date === undefined) return null
  const value = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(value.getTime())) return null
  return {
    iso: value.toISOString(),
    text: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
      value,
    ),
  }
}

function ChangeProposalCard(props: ChangeProposalCardProps) {
  const { author, date, summary, operations, onRefuseRest, disabled = false, className } = props
  const { locale, messages, formatNumber } = useCoreloomI18n()
  const t = messages.changeProposal
  const authorId = React.useId()
  const dateId = React.useId()
  const { rootRef, busy, said, act, refuseRest } = useDecisions(props)
  const announcement = useAnnouncement(said, operations)
  const when = formatDate(date, locale)
  const pending = operations.filter(isPending).length
  const locked = disabled || busy !== null
  return (
    <article
      ref={rootRef}
      data-slot="change-proposal-card"
      aria-labelledby={when ? `${authorId} ${dateId}` : authorId}
      // Focus lands here when the last pending operation is decided.
      tabIndex={-1}
      className={cn(
        'flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-card p-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring',
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <p
            id={authorId}
            className="min-w-0 text-[13px] font-semibold break-words text-foreground"
          >
            <Plain>{author}</Plain>
          </p>
          {when && (
            <time id={dateId} dateTime={when.iso} className="text-[12.5px] text-muted-foreground">
              {when.text}
            </time>
          )}
          <p className="ml-auto font-mono text-[11px] text-muted-foreground">
            {t.toReview(pending, formatNumber(pending), formatNumber(operations.length))}
          </p>
        </div>
        {summary && (
          <p
            dir="auto"
            className="text-[13px] leading-5 break-words whitespace-pre-line text-fg-secondary"
          >
            {balanceBidi(summary)}
          </p>
        )}
      </div>
      <ol
        aria-label={t.operations}
        className="m-0 flex list-none flex-col divide-y divide-border border-t border-border p-0 pt-4"
      >
        {operations.map((operation) => (
          <OperationItem
            key={operation.id}
            operation={operation}
            busy={busy?.kind === 'operation' && busy.id === operation.id ? busy.action : null}
            locked={locked}
            handlers={props}
            act={act}
          />
        ))}
      </ol>
      {onRefuseRest && pending >= 2 && (
        <div className="flex justify-end border-t border-border pt-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-action="refuse-rest"
            disabled={locked}
            onClick={refuseRest}
          >
            {busy?.kind === 'rest' ? <BusyIcon /> : <BanIcon aria-hidden />}
            {t.refuseRest}
          </Button>
        </div>
      )}
      {/* One live region for the card: says each decision once the app has saved it. The span is
          new for each one, so the same sentence twice (two failed saves) is said twice. */}
      <p role="status" className="sr-only">
        <span key={said?.seq ?? 0}>{announcement}</span>
      </p>
    </article>
  )
}

export {
  type ChangeEvidence,
  type ChangeOperation,
  type ChangeOperationHandler,
  type ChangeOperationState,
  changeOperationState,
  type ChangeOperationStatus,
  ChangeProposalCard,
  type ChangeProposalCardProps,
}
