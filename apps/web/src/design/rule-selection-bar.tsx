// What to do with the rules selected: how many, the room left in the project, Accept and Delete.
import { CheckIcon, Trash2Icon } from 'lucide-react'
import * as React from 'react'

import { ActionBar } from '@/components/ui/action-bar'
import { Button } from '@/components/ui/button'
import { Popconfirm } from '@/components/ui/popconfirm'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { getErrorMessage, TuyauError } from '@/lib/client'
import {
  type RuleProposal,
  useAcceptRuleProposals,
  useDeleteRuleProposals,
} from '@/lib/code-rule-passes'
import { overRoom } from '@/lib/design-views'
import { useT } from '@/lib/locale'
import { proposalRisks } from '@/lib/requirement-extraction'

/** At the top: the bar and the assistant's button hold the bottom of the screen. */
const AT_TOP = { position: 'top-center' } as const

export function RuleSelectionBar({
  projectId,
  rules,
  room,
  noteId,
  onClear,
  onHandled,
}: {
  projectId: number
  /** The rules selected, all of them shown by the filters. */
  rules: readonly RuleProposal[]
  /** How many requirements the project still takes; null until known. */
  room: number | null
  /** The general warning above the list, part of what Accept says of itself. */
  noteId: string
  onClear: () => void
  /** Once the rules named are accepted, deleted or found gone, and the list read again. */
  onHandled: (ids: readonly number[]) => void
}) {
  const t = useT().codeRules
  const d = useT().design
  const accept = useAcceptRuleProposals(projectId)
  const remove = useDeleteRuleProposals(projectId)
  const count = rules.length
  const over = room === null ? 0 : overRoom(count, room)
  const busy = accept.isPending || remove.isPending
  const ids = rules.map((rule) => rule.id)

  const acceptAll = async () => {
    try {
      const { accepted, missing, leftOut } = await accept.mutateAsync(ids)
      const complete = missing === 0 && leftOut === 0
      toast[complete ? 'success' : 'warning'](t.accepted(accepted, leftOut, missing), AT_TOP)
      onHandled(ids)
    } catch (error) {
      const full = error instanceof TuyauError && error.status === 409
      toast.error(full ? t.acceptFull : getErrorMessage(error, t.acceptFailed), AT_TOP)
    }
  }
  const deleteAll = async () => {
    try {
      const { deleted } = await remove.mutateAsync(ids)
      const missing = ids.length - deleted
      toast[missing === 0 ? 'success' : 'warning'](t.deleted(deleted, missing), AT_TOP)
      onHandled(ids)
    } catch (error) {
      toast.error(getErrorMessage(error, t.deleteFailed), AT_TOP)
    }
  }

  return (
    <ActionBar
      count={count}
      label={t.selection(count, room, over)}
      onClear={busy ? undefined : onClear}
      // On a phone, above the assistant's button.
      className="max-md:bottom-24 max-md:w-[calc(100vw-2rem)] max-md:flex-wrap max-md:justify-between max-md:[&>[aria-hidden]]:hidden max-md:[&>[data-slot=action-bar-count]]:basis-full max-md:[&>[data-slot=action-bar-count]]:whitespace-normal"
    >
      <AcceptButton
        rules={rules}
        noteId={noteId}
        disabled={busy || over > 0}
        pending={accept.isPending}
        onAccept={acceptAll}
      />
      <Popconfirm
        title={t.deleteTitle(count)}
        description={t.deleteText}
        confirmLabel={d.delete}
        cancelLabel={d.cancel}
        destructive
        onConfirm={deleteAll}
      >
        <Button variant="ghost" size="sm" disabled={busy}>
          <Trash2Icon aria-hidden /> {d.delete}
        </Button>
      </Popconfirm>
    </ActionBar>
  )
}

/** Accepts at once, or asks first when some of the rules hold what an agent could act on. */
function AcceptButton({
  rules,
  noteId,
  disabled,
  pending,
  onAccept,
}: {
  rules: readonly RuleProposal[]
  noteId: string
  disabled: boolean
  pending: boolean
  onAccept: () => Promise<void>
}) {
  const t = useT().codeRules
  const d = useT().design
  const [asking, setAsking] = React.useState(false)
  const risky = rules.filter(
    (rule) => proposalRisks({ statement: rule.statement, measure: null }).length > 0,
  ).length
  return (
    <Popconfirm
      open={asking}
      onOpenChange={(open) => {
        if (open && risky === 0) void onAccept()
        else setAsking(open)
      }}
      title={t.acceptRisky(rules.length, risky)}
      description={t.acceptRiskyText}
      confirmLabel={d.accept}
      cancelLabel={d.cancel}
      onConfirm={onAccept}
    >
      <Button size="sm" disabled={disabled} aria-describedby={noteId}>
        {pending ? <Spinner className="text-current" /> : <CheckIcon aria-hidden />} {d.accept}
      </Button>
    </Popconfirm>
  )
}
