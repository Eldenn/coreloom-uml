'use client'

// Coreloom UI — ChangeProposalCard's model: the shapes the app passes, the state each operation
// shows, and the hooks that run the app's handlers, say what happened and keep focus in the card.
// Installed with change-proposal-card; import from '@/components/ui/change-proposal-card'.
import * as React from 'react'

import { balanceBidi } from '@/lib/bidi'
import { useCoreloomI18n } from '@/lib/i18n'

/** Where an operation stands. Pending ones offer Accept / Refuse / Edit, refused ones Propose again. */
type ChangeOperationStatus = 'pending' | 'accepted' | 'refused' | 'stale' | 'failed'
/** What the card shows: the status, or `blocked` for a pending operation with `blockedBy`. */
type ChangeOperationState = ChangeOperationStatus | 'blocked'

/** A place in the code: `path`, and `line` when known. */
interface ChangeEvidence {
  path: string
  line?: number
  /** Where the place opens (the file on GitHub, say). Only http and https links are followed. */
  href?: string
}

/** One operation of a proposal. Every string is shown as plain text, never as HTML or Markdown. */
interface ChangeOperation {
  id: string
  /** The kind of change, as the app names it ("Add element", "Rename"). */
  type: string
  /** What it changes ("OrderService"). */
  target: string
  /** Default: pending. */
  status?: ChangeOperationStatus
  /** A sentence under the status: why it is stale or failed (a default is said otherwise). */
  reason?: string
  /** The operations to accept first, by name. Accept stays off while there are any. */
  blockedBy?: readonly string[]
  rationale?: string
  evidence?: readonly ChangeEvidence[]
  /** What changes, usually a FieldDiff. */
  diff?: React.ReactNode
  /** A preview of the result, such as a small diagram. */
  preview?: React.ReactNode
  /** Shows Edit when the card has `onEdit`. Default: true. */
  editable?: boolean
  /**
   * Shows Propose again on a refused operation when the card has `onProposeAgain`. False for an
   * operation refused in cascade, or whose refusal was already lifted: it has nothing to lift.
   * Default: true.
   */
  resendable?: boolean
}

/**
 * What the app does with an operation. Return the promise of the save (`mutateAsync`, not
 * `mutate`): the button spins and the card's buttons stay off until it settles, so a double click
 * sends nothing twice; a rejected one is announced and changes nothing. Settle it once the new
 * statuses are in the props (after the refetch), and focus follows the next operation.
 */
type ChangeOperationHandler = (operation: ChangeOperation) => unknown

interface ChangeProposalCardProps {
  /** Who proposed it, as one line of text ("deploy-bot via MCP"). */
  author: string
  /** When it was proposed: a Date, an ISO string or a timestamp. */
  date?: Date | string | number
  /** What the proposal does, in a few sentences of plain text. */
  summary?: string
  operations: readonly ChangeOperation[]
  /** Shows Accept on pending operations. */
  onAccept?: ChangeOperationHandler
  /** Shows Refuse on pending operations. */
  onRefuse?: ChangeOperationHandler
  /** Shows Edit on pending operations that are `editable`; the app opens its own form. */
  onEdit?: ChangeOperationHandler
  /**
   * Shows "Propose again" on refused operations that are `resendable`; the app makes them pending
   * again, or keeps them refused with `resendable: false`.
   */
  onProposeAgain?: ChangeOperationHandler
  /** Shows "Refuse the rest" while two operations or more are pending; gets those operations. */
  onRefuseRest?: (operations: ChangeOperation[]) => unknown
  /** Turns every button off, while the app saves say. Default: false. */
  disabled?: boolean
  className?: string
}

type OperationAction = 'refuse' | 'edit' | 'accept' | 'propose'
type Pressed =
  | {
      kind: 'operation'
      id: string
      index: number
      action: OperationAction
      /** The status when pressed: the operation is decided once it has another one. */
      from: ChangeOperationStatus
    }
  | { kind: 'rest' }
/** What the live region says, numbered so the same sentence twice is still announced twice. */
interface Said {
  seq: number
  what: Pressed | 'failed'
}

const ROW = '[data-slot="change-operation"]'

/** The state to show: a pending operation that waits for others is `blocked`. */
function changeOperationState(
  operation: Pick<ChangeOperation, 'status' | 'blockedBy'>,
): ChangeOperationState {
  const status = operation.status ?? 'pending'
  return status === 'pending' && (operation.blockedBy?.length ?? 0) > 0 ? 'blocked' : status
}

const statusOf = (operation: ChangeOperation) => operation.status ?? 'pending'
const isPending = (operation: ChangeOperation) => statusOf(operation) === 'pending'

/** The buttons an operation offers, in their order on screen, given the handlers the app wired. */
function operationActions(
  operation: ChangeOperation,
  handlers: Pick<ChangeProposalCardProps, 'onAccept' | 'onRefuse' | 'onEdit' | 'onProposeAgain'>,
): OperationAction[] {
  const status = statusOf(operation)
  if (status === 'refused')
    return handlers.onProposeAgain && operation.resendable !== false ? ['propose'] : []
  if (status !== 'pending') return []
  const actions: OperationAction[] = []
  if (handlers.onRefuse) actions.push('refuse')
  if (handlers.onEdit && operation.editable !== false) actions.push('edit')
  if (handlers.onAccept) actions.push('accept')
  return actions
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'then' in value &&
    typeof value.then === 'function'
  )
}

/**
 * Whether the app has handed back a new status for what was pressed. Propose again is also decided
 * when the app keeps the operation refused but lifts its refusal (`resendable: false`).
 */
function isDecided(pressed: Pressed, operations: readonly ChangeOperation[]) {
  if (pressed.kind === 'rest') return !operations.some(isPending)
  const operation = operations.find((o) => o.id === pressed.id)
  if (!operation || statusOf(operation) !== pressed.from) return true
  return pressed.action === 'propose' && operation.resendable === false
}

function rowIndex(rows: HTMLElement[], pressed: Pressed) {
  if (pressed.kind === 'rest') return 0
  const at = rows.findIndex((row) => row.dataset.id === pressed.id)
  return at === -1 ? pressed.index : at
}

/**
 * The card's own first button of the next operation still to review, from the pressed one's row
 * on. Only Accept / Refuse / Edit count: buttons inside a diff or a preview are the app's.
 */
function nextPendingButton(root: HTMLElement, pressed: Pressed) {
  const rows = [...root.querySelectorAll<HTMLElement>(ROW)]
  const start = rowIndex(rows, pressed)
  return [...rows.slice(start), ...rows.slice(0, start)]
    .filter((row) => row.dataset.state === 'pending' || row.dataset.state === 'blocked')
    .map((row) => row.querySelector<HTMLElement>('[data-action]:not(:disabled)'))
    .find((button) => button !== null)
}

/** The button that was pressed, when its operation is still as it was (the save failed, say). */
function pressedButton(root: HTMLElement, pressed: Pressed) {
  if (pressed.kind === 'rest') return root.querySelector<HTMLElement>('[data-action="refuse-rest"]')
  const rows = [...root.querySelectorAll<HTMLElement>(ROW)]
  const row = rows.at(rowIndex(rows, pressed))
  return row?.querySelector<HTMLElement>(`[data-action="${pressed.action}"]:not(:disabled)`)
}

/**
 * Keeps focus in the card when a button goes away (its operation was decided) or turns off (while
 * the app saves). Runs once per press, as soon as the save is over: the next pending operation's
 * first button, or the card when none is left; the pressed button again when nothing changed. Only
 * when focus fell back to the page, and never later: a refetch long after doesn't pull focus back.
 */
function useFocusAfterDecision(
  operations: readonly ChangeOperation[],
  busy: Pressed | null,
  presses: number,
) {
  const rootRef = React.useRef<HTMLElement>(null)
  const handledRef = React.useRef<Pressed | null>(null)
  React.useEffect(() => {
    const handled = handledRef.current
    const root = rootRef.current
    if (busy || !handled || !root || presses === 0) return
    handledRef.current = null
    const active = document.activeElement
    if (active && active !== document.body) return
    const target = isDecided(handled, operations)
      ? nextPendingButton(root, handled)
      : pressedButton(root, handled)
    ;(target ?? root).focus()
  }, [operations, busy, presses])
  return { rootRef, handledRef }
}

/** Runs the app's handlers, keeps the busy button, and remembers what to say. */
function useDecisions(props: ChangeProposalCardProps) {
  const { operations, onAccept, onRefuse, onEdit, onProposeAgain, onRefuseRest } = props
  const [busy, setBusy] = React.useState<Pressed | null>(null)
  const [said, setSaid] = React.useState<Said | null>(null)
  // Counts presses, so focus is settled once right after a handler that returns no promise.
  const [presses, setPresses] = React.useState(0)
  const { rootRef, handledRef } = useFocusAfterDecision(operations, busy, presses)
  const say = (what: Said['what']) => {
    setSaid((now) => ({ seq: (now?.seq ?? 0) + 1, what }))
  }

  const run = (pressed: Pressed, call: () => unknown) => {
    const result = call()
    const waits = isThenable(result)
    // Edit decides nothing: focus is only kept while its promise, if any, turns the buttons off.
    if (pressed.kind === 'rest' || pressed.action !== 'edit' || waits) handledRef.current = pressed
    setPresses((n) => n + 1)
    if (!waits) return
    setBusy(pressed)
    void Promise.resolve(result).then(
      () => {
        setBusy(null)
      },
      () => {
        setBusy(null)
        say('failed')
      },
    )
  }
  const act = (operation: ChangeOperation, action: OperationAction) => {
    const handler = { accept: onAccept, refuse: onRefuse, edit: onEdit, propose: onProposeAgain }[
      action
    ]
    if (!handler) return
    const index = operations.indexOf(operation)
    const pressed: Pressed = {
      kind: 'operation',
      id: operation.id,
      index,
      action,
      from: statusOf(operation),
    }
    if (action !== 'edit') say(pressed)
    run(pressed, () => handler(operation))
  }
  const refuseRest = () => {
    if (!onRefuseRest) return
    const pressed: Pressed = { kind: 'rest' }
    say(pressed)
    run(pressed, () => onRefuseRest(operations.filter(isPending)))
  }
  return { rootRef, busy, said, act, refuseRest }
}

/** What the card's live region says, read from the statuses the app handed back. */
function useAnnouncement(said: Said | null, operations: readonly ChangeOperation[]) {
  const t = useCoreloomI18n().messages.changeProposal
  if (!said) return ''
  const { what } = said
  if (what === 'failed') return t.failed
  if (!isDecided(what, operations)) return ''
  if (what.kind === 'rest') return t.restRefused
  const operation = operations.find((o) => o.id === what.id)
  if (!operation) return ''
  const target = balanceBidi(operation.target)
  // Kept refused, its refusal lifted: saying "Refused" again would read as a second refusal.
  if (what.action === 'propose' && statusOf(operation) === what.from) return t.proposedAgain(target)
  return t.announce(t.status[changeOperationState(operation)], target)
}

export {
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
}
