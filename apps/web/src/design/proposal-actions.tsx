// Keep and Dismiss of a decision a coding agent proposed (MCP tool `propose_decision`): kept, it
// becomes the owner's and counts; dismissed, it is deleted. Until then the API leaves it out of
// everything a model or an agent reads.
import { CheckIcon, XIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Popconfirm } from '@/components/ui/popconfirm'
import { toast } from '@/components/ui/sonner'
import { getErrorMessage } from '@/lib/client'
import { type Decision, useDeleteDecision, useKeepDecision } from '@/lib/design-records'
import { useT } from '@/lib/locale'

export function ProposalActions({
  projectId,
  proposal,
  onDismiss,
  onReviewed,
}: {
  projectId: number
  proposal: Decision
  /** Before the dismissal is asked. */
  onDismiss?: () => void
  /** Once it is kept or dismissed: its buttons are gone, focus goes elsewhere. */
  onReviewed: () => void
}) {
  const t = useT().design
  const keep = useKeepDecision(projectId)
  const dismiss = useDeleteDecision(projectId)
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label={t.keepItem(proposal.title)}
        disabled={keep.isPending}
        onClick={() => {
          // Not `mutate`: once kept these buttons are gone, and its callbacks with them.
          keep
            .mutateAsync(proposal.id)
            .then(() => {
              toast.success(t.proposalKept)
              onReviewed()
            })
            .catch((error: unknown) => {
              toast.error(getErrorMessage(error, t.failed))
            })
        }}
      >
        <CheckIcon aria-hidden /> {t.keep}
      </Button>
      <Popconfirm
        title={t.dismissItem(proposal.title)}
        description={t.dismissText}
        confirmLabel={t.dismiss}
        cancelLabel={t.cancel}
        destructive
        align="end"
        onConfirm={async () => {
          onDismiss?.()
          try {
            await dismiss.mutateAsync(proposal.id)
            toast.success(t.proposalDismissed)
            onReviewed()
          } catch (error) {
            toast.error(getErrorMessage(error, t.failed))
          }
        }}
      >
        <Button variant="ghost" size="sm" aria-label={t.dismissItem(proposal.title)}>
          <XIcon aria-hidden /> {t.dismiss}
        </Button>
      </Popconfirm>
    </>
  )
}
