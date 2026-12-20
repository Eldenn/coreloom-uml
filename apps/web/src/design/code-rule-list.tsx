// The rules a search in the code proposed, grouped by business module: each accepted (created
// through the usual requirement route, then linked to the nodes it rests on) or dismissed. They
// live in this page only, and the list says so.
import { CheckIcon, TriangleAlertIcon, XIcon } from 'lucide-react'
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { getErrorMessage } from '@/lib/client'
import { type RuleModule, type RuleProposal, useAcceptRule } from '@/lib/code-rule-passes'
import { type ListedRule, rulesByModule } from '@/lib/code-rules'
import { DESIGN_LIMITS, useRequirements } from '@/lib/design-records'
import { useLocale, useT } from '@/lib/locale'
import { proposalRisks } from '@/lib/requirement-extraction'
import { evidencePlace, shortCommit } from '@/lib/requirement-review'

type Rule = ListedRule<RuleProposal>

/** The rules of this page: listed once each, the commit each module's pass read, those left out. */
export interface FoundRules {
  listed: Rule[]
  seen: Set<string>
  leftOut: number
  commits: Map<string, string>
}

/**
 * Accepts one rule at a time: the requirement, then its code links; a link that fails is said,
 * and the requirement stays. Answers whether the requirement was created.
 */
function useAcceptOne(projectId: number) {
  const t = useT().codeRules
  const d = useT().design
  const accept = useAcceptRule(projectId)
  const [accepting, setAccepting] = React.useState<string | null>(null)
  const run = async (rule: Rule): Promise<boolean> => {
    setAccepting(rule.key)
    try {
      const outcome = await accept.mutateAsync(rule.proposal)
      if (outcome.kind === 'full') {
        toast.error(d.proposalFull)
        return false
      }
      if (outcome.kind === 'failed') {
        toast.error(getErrorMessage(outcome.error, d.proposalAcceptFailed))
        return false
      }
      if (outcome.linksFailed > 0) toast.warning(t.linksFailed(outcome.linksFailed))
      else toast.success(d.proposalAccepted)
      return true
    } finally {
      setAccepting(null)
    }
  }
  return { accepting, run }
}

/**
 * The rules proposed, grouped by module, each accepted or dismissed. When one leaves the list,
 * focus goes to the first button of the one now in its place, or to the heading once it is empty.
 */
export function RuleList({
  projectId,
  modules,
  found,
  running,
  onRemove,
}: {
  projectId: number
  modules: readonly RuleModule[]
  found: FoundRules
  running: boolean
  onRemove: (keys: ReadonlySet<string>) => void
}) {
  const t = useT().codeRules
  const d = useT().design
  const { locale } = useLocale()
  const accept = useAcceptOne(projectId)
  const stored = useRequirements(projectId).data?.length ?? 0
  const remaining = Math.max(0, DESIGN_LIMITS.requirementsPerProject - stored)
  const listRef = React.useRef<HTMLDivElement>(null)
  const headingRef = React.useRef<HTMLHeadingElement>(null)
  const focusAt = React.useRef<number | null>(null)
  const id = React.useId()
  const roomId = `${id}-room`

  React.useLayoutEffect(() => {
    const index = focusAt.current
    if (index === null) return
    focusAt.current = null
    const items = listRef.current?.querySelectorAll<HTMLElement>('[data-slot="item"]') ?? []
    const next = items.length > 0 ? items[Math.min(index, items.length - 1)] : undefined
    const target = next?.querySelector<HTMLButtonElement>('button:not(:disabled)')
    ;(target ?? headingRef.current)?.focus()
  }, [found.listed])

  const groups = rulesByModule(found.listed, modules)
  const ordered = groups.flatMap((group) => group.rules)
  // Read when a rule leaves, which may be after an accept's await: the list as it is then.
  const orderedRef = React.useRef<Rule[]>(ordered)
  React.useLayoutEffect(() => {
    orderedRef.current = ordered
  })
  const remove = (keys: ReadonlySet<string>) => {
    focusAt.current = Math.max(
      0,
      orderedRef.current.findIndex((rule) => keys.has(rule.key)),
    )
    onRemove(keys)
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
          {t.proposals} ({new Intl.NumberFormat(locale).format(found.listed.length)})
        </h3>
        {found.listed.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={accept.accepting !== null}
            onClick={() => {
              remove(new Set(found.listed.map((rule) => rule.key)))
            }}
          >
            {d.dismissAll}
          </Button>
        )}
      </div>
      <Alert variant="warning" role="note">
        <TriangleAlertIcon aria-hidden />
        <AlertDescription>{t.lostNote}</AlertDescription>
      </Alert>
      <p id={roomId} className="m-0 text-[13px] text-muted-foreground">
        {remaining === 0
          ? d.extractFull(DESIGN_LIMITS.requirementsPerProject)
          : d.extractRemaining(remaining)}
        {found.leftOut > 0 && ` ${t.leftOut(found.leftOut)}`}
      </p>
      {found.listed.length === 0 && !running && (
        <p className="m-0 text-[13px] text-muted-foreground">{t.noProposal}</p>
      )}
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
                      key={rule.key}
                      rule={rule}
                      commit={found.commits.get(rule.moduleKey) ?? null}
                      full={remaining === 0}
                      roomId={roomId}
                      accepting={accept.accepting === rule.key}
                      busy={accept.accepting !== null}
                      onAccept={() => {
                        void accept.run(rule).then((created) => {
                          if (created) remove(new Set([rule.key]))
                        })
                      }}
                      onDismiss={() => {
                        remove(new Set([rule.key]))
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
  rule,
  commit,
  full,
  roomId,
  accepting,
  busy,
  onAccept,
  onDismiss,
}: {
  rule: Rule
  commit: string | null
  /** The project holds its limit: accepting is refused, the element `roomId` says why. */
  full: boolean
  roomId: string
  accepting: boolean
  /** Another rule is being accepted: one at a time. */
  busy: boolean
  onAccept: () => void
  onDismiss: () => void
}) {
  const t = useT().codeRules
  const d = useT().design
  const { proposal } = rule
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
        {proposal.evidence.length > 0 && <Evidence evidence={proposal.evidence} commit={commit} />}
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
          {accepting ? <Spinner /> : <CheckIcon />} {d.accept}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={d.dismissItem(proposal.statement)}
          disabled={accepting}
          onClick={onDismiss}
        >
          <XIcon /> {d.dismiss}
        </Button>
      </ItemActions>
    </Item>
  )
}

/** Where the code applies a rule: the lines at the session's commit, on GitHub when it is there. */
function Evidence({
  evidence,
  commit,
}: {
  evidence: RuleProposal['evidence']
  commit: string | null
}) {
  const t = useT().codeRules
  const id = React.useId()
  return (
    <div className="flex flex-col gap-0.5">
      <p id={id} className="m-0 text-[11px] text-muted-foreground">
        {t.evidence(commit === null ? '' : shortCommit(commit))}
      </p>
      <ul aria-labelledby={id} className="m-0 flex list-none flex-col gap-0.5 p-0 text-[12px]">
        {evidence.map((item) => {
          const place = evidencePlace(item)
          return (
            <li key={place} className="font-mono break-all">
              {/* The address is the API's (github.com, the session's commit), never the model's. */}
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
