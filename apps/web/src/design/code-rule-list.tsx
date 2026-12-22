// The rules a run found in the code, as the API stores them, grouped by business module: each
// accepted (the API makes the requirement and links the nodes it rests on) or deleted, and all
// deleted at once after a confirmation. They stay until the owner does one or the other.
import { CheckIcon, Trash2Icon, TriangleAlertIcon } from 'lucide-react'
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item'
import { Popconfirm } from '@/components/ui/popconfirm'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { getErrorMessage, TuyauError } from '@/lib/client'
import {
  type RuleModule,
  type RuleProposal,
  useAcceptRuleProposal,
  useDeleteAllRuleProposals,
  useDeleteRuleProposal,
} from '@/lib/code-rule-passes'
import { rulesByModule } from '@/lib/code-rules'
import { DESIGN_LIMITS, useRequirements } from '@/lib/design-records'
import { useLocale, useT } from '@/lib/locale'
import { proposalRisks } from '@/lib/requirement-extraction'
import { evidencePlace, shortCommit } from '@/lib/requirement-review'

/** Accepts or deletes one proposal at a time, and says how it went. */
function useDecideOne(projectId: number) {
  const t = useT().codeRules
  const d = useT().design
  const accept = useAcceptRuleProposal(projectId)
  const remove = useDeleteRuleProposal(projectId)
  const [busy, setBusy] = React.useState<{ id: number; action: 'accept' | 'delete' } | null>(null)
  const run = async (rule: RuleProposal, action: 'accept' | 'delete') => {
    setBusy({ id: rule.id, action })
    try {
      if (action === 'delete') {
        await remove.mutateAsync(rule)
        return
      }
      const { leftOut } = await accept.mutateAsync(rule)
      if (leftOut > 0) toast.warning(t.linksLeftOut(leftOut))
      else toast.success(d.proposalAccepted)
    } catch (error) {
      if (action === 'delete') toast.error(getErrorMessage(error, t.deleteFailed))
      else if (error instanceof TuyauError && error.status === 409) toast.error(d.proposalFull)
      else toast.error(getErrorMessage(error, d.proposalAcceptFailed))
    } finally {
      setBusy(null)
    }
  }
  return { busy, run }
}

/**
 * The stored proposals, grouped by module, each accepted or deleted. When one leaves the list,
 * focus goes to the first button of the one now in its place, or to the heading once it is empty.
 */
export function RuleList({
  projectId,
  modules,
  proposals,
  newestCommit,
}: {
  projectId: number
  modules: readonly RuleModule[]
  proposals: readonly RuleProposal[]
  /** The commit of the newest ready map, when known: a proposal read at another says so. */
  newestCommit: string | null
}) {
  const t = useT().codeRules
  const d = useT().design
  const { locale } = useLocale()
  const decide = useDecideOne(projectId)
  const removeAll = useDeleteAllRuleProposals(projectId)
  const stored = useRequirements(projectId).data?.length ?? 0
  const remaining = Math.max(0, DESIGN_LIMITS.requirementsPerProject - stored)
  const listRef = React.useRef<HTMLDivElement>(null)
  const headingRef = React.useRef<HTMLHeadingElement>(null)
  const focusAt = React.useRef<number | null>(null)
  const id = React.useId()
  const roomId = `${id}-room`

  const groups = rulesByModule(proposals, modules)
  const ordered = groups.flatMap((group) => group.rules)
  const count = ordered.length

  // Once the one decided is gone from the list (the list was read again), focus moves on.
  React.useLayoutEffect(() => {
    const index = focusAt.current
    if (index === null) return
    focusAt.current = null
    const items = listRef.current?.querySelectorAll<HTMLElement>('[data-slot="item"]') ?? []
    const next = items.length > 0 ? items[Math.min(index, items.length - 1)] : undefined
    const target = next?.querySelector<HTMLButtonElement>('button:not(:disabled)')
    ;(target ?? headingRef.current)?.focus()
  }, [count])

  const decideOne = (rule: RuleProposal, action: 'accept' | 'delete') => {
    focusAt.current = Math.max(
      0,
      ordered.findIndex((item) => item.id === rule.id),
    )
    void decide.run(rule, action)
  }

  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3
          ref={headingRef}
          id={id}
          tabIndex={-1}
          className="m-0 text-sm font-medium text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          {t.proposals} ({new Intl.NumberFormat(locale).format(count)})
        </h3>
        {count > 0 && (
          <Popconfirm
            title={t.deleteAllTitle(count)}
            description={t.deleteAllText}
            confirmLabel={d.delete}
            cancelLabel={d.cancel}
            destructive
            align="end"
            onConfirm={async () => {
              focusAt.current = 0
              try {
                await removeAll.mutateAsync()
              } catch (error) {
                toast.error(getErrorMessage(error, t.deleteFailed))
              }
            }}
          >
            <Button variant="ghost" size="sm" disabled={decide.busy !== null}>
              {t.deleteAll}
            </Button>
          </Popconfirm>
        )}
      </div>
      <p className="m-0 text-[13px] text-muted-foreground">{t.keptNote}</p>
      <p id={roomId} className="m-0 text-[13px] text-muted-foreground">
        {remaining === 0
          ? d.extractFull(DESIGN_LIMITS.requirementsPerProject)
          : d.extractRemaining(remaining)}
      </p>
      {groups.length > 0 && (
        <div ref={listRef} className="flex flex-col gap-4">
          {groups.map((group, index) => {
            // Module keys hold slashes and spaces: ids are numbered instead.
            const groupId = `${id}-group-${String(index)}`
            return (
              <section key={group.key} aria-labelledby={groupId} className="flex flex-col gap-2">
                <h4 id={groupId} className="m-0 text-[13px] font-medium break-words">
                  {t.moduleRules(group.name, group.rules.length)}
                </h4>
                <ItemGroup aria-labelledby={groupId} className="gap-2">
                  {group.rules.map((rule) => (
                    <RuleItem
                      key={rule.id}
                      proposal={rule}
                      older={newestCommit !== null && rule.commit !== newestCommit}
                      full={remaining === 0}
                      roomId={roomId}
                      doing={decide.busy?.id === rule.id ? decide.busy.action : null}
                      busy={decide.busy !== null || removeAll.isPending}
                      onAccept={() => {
                        decideOne(rule, 'accept')
                      }}
                      onDelete={() => {
                        decideOne(rule, 'delete')
                      }}
                    />
                  ))}
                </ItemGroup>
              </section>
            )
          })}
        </div>
      )}
    </section>
  )
}

function RuleItem({
  proposal,
  older,
  full,
  roomId,
  doing,
  busy,
  onAccept,
  onDelete,
}: {
  proposal: RuleProposal
  /** Read at another commit than the newest ready map's. */
  older: boolean
  /** The project holds its limit: accepting is refused, the element `roomId` says why. */
  full: boolean
  roomId: string
  /** What is being done to this one, or null. */
  doing: 'accept' | 'delete' | null
  /** One is being accepted or deleted: one at a time. */
  busy: boolean
  onAccept: () => void
  onDelete: () => void
}) {
  const t = useT().codeRules
  const d = useT().design
  const risks = proposalRisks({ statement: proposal.statement, measure: null })
  const riskId = React.useId()
  const opinionId = React.useId()
  // The consequence of accepting is always part of the button's description.
  const describedBy = [opinionId, full ? roomId : null, risks.length > 0 ? riskId : null]
    .filter((value) => value !== null)
    .join(' ')
  return (
    <Item variant="outline" size="sm" className="flex-col items-stretch sm:flex-row sm:items-start">
      <ItemContent className="min-w-0 gap-1.5">
        <ItemTitle className="flex flex-wrap items-center gap-2 font-normal">
          <Badge variant={proposal.priority === 'must' ? 'default' : 'secondary'}>
            {d.priorities[proposal.priority]}
          </Badge>
          <Badge variant="outline">{d.categories[proposal.category]}</Badge>
        </ItemTitle>
        {/* The statement is plain text: nothing in it is ever made a link. */}
        <p className="m-0 text-sm break-words text-foreground">{proposal.statement}</p>
        {risks.length > 0 && (
          // A note, not an alert: rules arrive in batches, each would interrupt the reader.
          <Alert variant="warning" role="note" id={riskId}>
            <TriangleAlertIcon aria-hidden />
            <AlertTitle className="flex flex-col gap-0.5">
              {risks.map((risk) => (
                <span key={risk}>{d.proposalRisks[risk]}</span>
              ))}
            </AlertTitle>
            <AlertDescription>{d.proposalRiskNote}</AlertDescription>
          </Alert>
        )}
        {proposal.evidence.length > 0 && (
          <Evidence evidence={proposal.evidence} commit={proposal.commit} />
        )}
        {older && <p className="m-0 text-[12px] text-foreground">{t.olderCommit}</p>}
        {proposal.codeKeys.length > 0 && (
          <p className="m-0 text-[12px] text-muted-foreground">
            {t.codeKeys(proposal.codeKeys.length)}
          </p>
        )}
        <p id={opinionId} className="m-0 text-[12px] text-muted-foreground">
          {t.opinion}
        </p>
      </ItemContent>
      <ItemActions className="justify-end">
        <Button
          variant="outline"
          size="sm"
          aria-label={d.acceptItem(proposal.statement)}
          aria-describedby={describedBy}
          disabled={full || busy}
          onClick={onAccept}
        >
          {doing === 'accept' ? <Spinner /> : <CheckIcon />} {d.accept}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t.deleteItem(proposal.statement)}
          disabled={busy}
          onClick={onDelete}
        >
          {doing === 'delete' ? <Spinner /> : <Trash2Icon />} {d.delete}
        </Button>
      </ItemActions>
    </Item>
  )
}

/** Where the code applies a rule: the lines at the commit it was read at, on GitHub when there. */
function Evidence({ evidence, commit }: { evidence: RuleProposal['evidence']; commit: string }) {
  const t = useT().codeRules
  const id = React.useId()
  return (
    <div className="flex flex-col gap-0.5">
      <p id={id} className="m-0 text-[11px] text-muted-foreground">
        {t.evidence(shortCommit(commit))}
      </p>
      <ul aria-labelledby={id} className="m-0 flex list-none flex-col gap-0.5 p-0 text-[12px]">
        {evidence.map((item) => {
          const place = evidencePlace(item)
          return (
            <li key={place} className="font-mono break-all">
              {/* The address is the API's (github.com, the proposal's commit), never the model's. */}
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
                <span className="text-foreground">{place}</span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
