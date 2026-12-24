// Everything a rule found in the code holds: where the code applies it, what accepting it links,
// what to check in its text, and Accept and Delete for it alone.
import { CheckIcon, Trash2Icon, TriangleAlertIcon } from 'lucide-react'
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Popconfirm } from '@/components/ui/popconfirm'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { ItemSheet, SheetField } from '@/design/item-sheet'
import { getErrorMessage, TuyauError } from '@/lib/client'
import {
  type RuleProposal,
  useAcceptRuleProposal,
  useDeleteRuleProposal,
} from '@/lib/code-rule-passes'
import { DESIGN_LIMITS } from '@/lib/design-records'
import { useT } from '@/lib/locale'
import { proposalRisks } from '@/lib/requirement-extraction'
import { evidencePlace, shortCommit } from '@/lib/requirement-review'

export function RuleSheet({
  projectId,
  rule,
  moduleName,
  older,
  full,
  noteId,
  onLeaving,
  onHandled,
  onClose,
  onClosed,
}: {
  projectId: number
  rule: RuleProposal | undefined
  moduleName: string
  /** Read at another commit than the newest ready map's. */
  older: boolean
  /** The project holds its limit of requirements. */
  full: boolean
  /** The general warning above the list, part of what Accept says of itself. */
  noteId: string
  /** Before it is accepted or deleted. */
  onLeaving: (rule: RuleProposal) => void
  /** Once it is: this sheet may be closed by then, or show another rule. */
  onHandled: (rule: RuleProposal) => void
  onClose: () => void
  onClosed: (rule: RuleProposal) => void
}) {
  const t = useT().codeRules
  const d = useT().design
  const accept = useAcceptRuleProposal(projectId)
  const remove = useDeleteRuleProposal(projectId)
  const busy = accept.isPending || remove.isPending
  const risksId = React.useId()
  const fullId = React.useId()

  const acceptOne = async (item: RuleProposal) => {
    onLeaving(item)
    try {
      const { leftOut } = await accept.mutateAsync(item)
      if (leftOut > 0) toast.warning(t.linksLeftOut(leftOut))
      else toast.success(d.proposalAccepted)
      onHandled(item)
    } catch (error) {
      if (error instanceof TuyauError && error.status === 409) toast.error(d.proposalFull)
      else toast.error(getErrorMessage(error, d.proposalAcceptFailed))
    }
  }
  const deleteOne = async (item: RuleProposal) => {
    onLeaving(item)
    try {
      await remove.mutateAsync(item)
      onHandled(item)
    } catch (error) {
      toast.error(getErrorMessage(error, t.deleteFailed))
    }
  }

  return (
    <ItemSheet
      item={rule}
      title={(item) => item.statement}
      description={(item) =>
        `${d.priorities[item.priority]} · ${d.categories[item.category]} · ${moduleName}`
      }
      onClose={onClose}
      onClosed={onClosed}
      footer={(item) => (
        <>
          <Popconfirm
            title={t.deleteTitle(1)}
            description={t.deleteText}
            confirmLabel={d.delete}
            cancelLabel={d.cancel}
            destructive
            align="end"
            onConfirm={() => deleteOne(item)}
          >
            <Button
              variant="ghost"
              size="sm"
              aria-label={t.deleteItem(item.statement)}
              disabled={busy}
            >
              <Trash2Icon aria-hidden /> {d.delete}
            </Button>
          </Popconfirm>
          <Button
            size="sm"
            aria-label={d.acceptItem(item.statement)}
            aria-describedby={[noteId, risksOf(item).length > 0 && risksId, full && fullId]
              .filter(Boolean)
              .join(' ')}
            disabled={full || busy}
            onClick={() => void acceptOne(item)}
          >
            {accept.isPending ? <Spinner className="text-current" /> : <CheckIcon aria-hidden />}{' '}
            {d.accept}
          </Button>
        </>
      )}
    >
      {(item) => (
        <>
          <Risks id={risksId} risks={risksOf(item)} />
          {item.evidence.length > 0 && <Evidence rule={item} />}
          <div className="flex flex-col gap-1.5 text-[13px] text-muted-foreground">
            {older && <p className="m-0">{t.olderCommit}</p>}
            {item.codeKeys.length > 0 && <p className="m-0">{t.codeKeys(item.codeKeys.length)}</p>}
            {full && (
              <p id={fullId} className="m-0">
                {d.extractFull(DESIGN_LIMITS.requirementsPerProject)}
              </p>
            )}
          </div>
        </>
      )}
    </ItemSheet>
  )
}

const risksOf = (rule: RuleProposal) => proposalRisks({ statement: rule.statement, measure: null })

function Risks({ id, risks }: { id: string; risks: ReturnType<typeof risksOf> }) {
  const d = useT().design
  if (risks.length === 0) return null
  return (
    <Alert id={id} variant="warning" role="note">
      <TriangleAlertIcon aria-hidden />
      <AlertTitle className="flex flex-col gap-0.5">
        {risks.map((risk) => (
          <span key={risk}>{d.proposalRisks[risk]}</span>
        ))}
      </AlertTitle>
      <AlertDescription>{d.proposalRiskNote}</AlertDescription>
    </Alert>
  )
}

/** The lines that apply the rule, at the commit it was read at, on GitHub when it is there. */
function Evidence({ rule }: { rule: RuleProposal }) {
  const t = useT().codeRules
  return (
    <SheetField label={t.evidence(shortCommit(rule.commit))}>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
        {rule.evidence.map((item) => {
          const place = evidencePlace(item)
          return (
            <li key={place} className="font-mono break-all">
              {/* The address is the API's (github.com, the rule's commit), never the model's. */}
              {item.url ? (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-sm text-primary-text underline underline-offset-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
                >
                  {place}
                </a>
              ) : (
                place
              )}
            </li>
          )
        })}
      </ul>
    </SheetField>
  )
}
