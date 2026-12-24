// The review of a project's architecture proposals (behind `architecture-agents` and
// `architecture-model`): what waits for the owner in the Model tab's "To review" part (the
// coding agents' decisions in one line that links to the Design tab, then one card per
// proposal), the proposals that ended in the history, the pending operations about one element
// on its sheet, and the counter next to the Model tab's name. All of it hidden while either flag
// is off.
import { Link } from '@tanstack/react-router'
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { type ChangeOperation, ChangeProposalCard } from '@/components/ui/change-proposal-card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import { proposalErrorMessage } from '@/lib/architecture-proposal-errors'
import {
  authorLine,
  cardOperation,
  concernsElement,
  ENDED_PROPOSAL_STATUSES,
  type EndedProposalStatus,
  type Proposal,
  PROPOSAL_ORIGINS,
  type ProposalItem,
  type ProposalOrigin,
  resendShown,
  usePendingProposals,
  useProposalDetails,
  useProposalHistory,
  useProposalsCount,
  useProposalsShown,
  useProposeAgain,
} from '@/lib/architecture-proposals'
import { useCoreloomI18n } from '@/lib/i18n'
import { useT } from '@/lib/locale'
import { shownProposals } from '@/lib/proposal-decisions'
import { OperationDiff, ReviewCard } from '@/model/proposal-card'
import { hasPendingViewOps, type ReviewReads, useReviewReads } from '@/model/use-review-reads'
import { useWhenRendered } from '@/model/use-when-rendered'

/**
 * What waits for the owner (operations and the coding agents' decisions), next to the Model tab's
 * name; nothing while nothing waits or a flag is off.
 */
export function ProposalsCounter({ projectId }: { projectId: number }) {
  const t = useT().proposals
  const shown = useProposalsShown()
  const count = useProposalsCount(projectId, shown)
  if (!shown || !count.data) return null
  const waiting = count.data.operations + count.data.decisions
  if (waiting === 0) return null
  return <Badge variant="warning">{t.counter(waiting)}</Badge>
}

/**
 * The proposals decided during this visit, shared by "To review" (which keeps them shown) and the
 * history (which leaves them out meanwhile, so none shows twice). Without a provider (an element's
 * sheet over the editor), each list keeps its own.
 */
interface KeptProposals {
  kept: readonly number[]
  keep: (proposalId: number) => void
  release: (proposalId: number) => void
}

const KeptProposalsContext = React.createContext<KeptProposals | null>(null)

function useKeptState(): KeptProposals {
  const [kept, setKept] = React.useState<readonly number[]>([])
  const keep = React.useCallback((proposalId: number) => {
    setKept((ids) => (ids.includes(proposalId) ? ids : [...ids, proposalId]))
  }, [])
  const release = React.useCallback((proposalId: number) => {
    setKept((ids) => ids.filter((id) => id !== proposalId))
  }, [])
  return React.useMemo(() => ({ kept, keep, release }), [kept, keep, release])
}

/** Shares the proposals decided during the visit between "To review" and the history. */
export function ProposalReviewProvider({ children }: { children: React.ReactNode }) {
  const value = useKeptState()
  return <KeptProposalsContext value={value}>{children}</KeptProposalsContext>
}

function useKept(): KeptProposals {
  const own = useKeptState()
  return React.use(KeptProposalsContext) ?? own
}

/**
 * The proposals to show: those waiting, plus those the owner decided an operation of during this
 * visit (read one by one once they leave the pending list), newest first (`shownProposals`). A
 * decision that ends a proposal then never takes its card away under the owner's focus: the card
 * moves focus to what is left and its live region says what happened. A settled one is let go
 * (`release`) once focus leaves its card, and all go when the page is left.
 */
function useShownProposals(projectId: number, pending: readonly Proposal[] | undefined) {
  const { kept, keep, release } = useKept()
  const [decided, setDecided] = React.useState<ReadonlySet<number>>(() => new Set())
  const details = useProposalDetails(projectId, kept)
  const proposals = shownProposals(
    pending ?? [],
    kept,
    details.map((detail) => detail.data),
  )
  const onDecide = React.useCallback(
    (proposalId: number, itemIds: readonly number[]) => {
      keep(proposalId)
      setDecided((ids) => new Set([...ids, ...itemIds]))
    },
    [keep],
  )
  return { proposals, decided, onDecide, release }
}

/**
 * Lets a settled proposal go once focus leaves its card for somewhere else on the page (never
 * while focus is inside it, where the card has just put it).
 */
function releaseOnLeave(proposal: Proposal, release: (proposalId: number) => void) {
  return (event: React.FocusEvent<HTMLElement>) => {
    if (proposal.status === 'pending') return
    if (event.currentTarget.contains(event.relatedTarget)) return
    release(proposal.id)
  }
}

/** A list read from the API: a skeleton while it loads, a retry when it failed, else `children`. */
function Loaded({
  query,
  children,
}: {
  query: { isPending: boolean; isError: boolean; refetch: () => unknown }
  children: () => React.ReactNode
}) {
  const t = useT().proposals
  if (query.isPending) return <Skeleton className="h-32 w-full" />
  if (!query.isError) return children()
  return (
    <Alert variant="destructive">
      <AlertTitle>{t.loadFailed}</AlertTitle>
      <AlertDescription>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          {t.retry}
        </Button>
      </AlertDescription>
    </Alert>
  )
}

function SectionHeading({ id, title, hint }: { id: string; title: string; hint: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <h2 id={id} className="m-0 font-semibold text-base text-foreground">
        {title}
      </h2>
      <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{hint}</p>
    </div>
  )
}

// ── "To review" ─────────────────────────────────────────────────────────────────────────────────

/** The Model tab's "To review" part; nothing while a flag is off. */
export function ProposalsToReview({ projectId }: { projectId: number }) {
  const shown = useProposalsShown()
  if (!shown) return null
  return <ToReview projectId={projectId} />
}

function ToReview({ projectId }: { projectId: number }) {
  const t = useT().proposals
  const headingId = React.useId()
  const pending = usePendingProposals(projectId, true)
  const count = useProposalsCount(projectId, true)
  const decisions = count.data?.decisions ?? 0
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <SectionHeading id={headingId} title={t.toReview} hint={t.toReviewHint} />
      {decisions > 0 && (
        <p className="m-0 flex flex-wrap items-baseline gap-x-2 text-[14px] text-foreground">
          {t.decisionsWaiting(decisions)}
          <Link
            to="/projects/$projectId"
            params={{ projectId }}
            search={{ tab: 'design', list: 'decisions' }}
            className="rounded-sm text-primary-text underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring"
          >
            {t.openDesign}
          </Link>
        </p>
      )}
      <Loaded query={pending}>
        {() => <PendingCards projectId={projectId} pending={pending.data} />}
      </Loaded>
    </section>
  )
}

function PendingCards({
  projectId,
  pending,
}: {
  projectId: number
  pending: { data: Proposal[]; total: number } | undefined
}) {
  const t = useT().proposals
  const { proposals, onDecide, release } = useShownProposals(projectId, pending?.data)
  const reads = useReviewReads(projectId, hasPendingViewOps(proposals))
  if (proposals.length === 0)
    return <p className="m-0 text-[14px] text-muted-foreground">{t.none}</p>
  const shown = pending?.data.length ?? 0
  return (
    <>
      {pending && pending.total > shown && (
        <p className="m-0 text-[13px] text-muted-foreground">{t.truncated(shown, pending.total)}</p>
      )}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {proposals.map((proposal) => (
          <li
            key={proposal.id}
            className="flex flex-col gap-2"
            onBlur={releaseOnLeave(proposal, release)}
          >
            <ReviewCard
              projectId={projectId}
              proposal={proposal}
              reads={reads}
              refuseRest
              drafts
              onDecide={onDecide}
            />
          </li>
        ))}
      </ul>
    </>
  )
}

// ── History ─────────────────────────────────────────────────────────────────────────────────────

const ALL = 'all'

/** The proposals that ended, filtered by status and origin, with "Propose again". */
export function ProposalHistory({ projectId }: { projectId: number }) {
  const shown = useProposalsShown()
  if (!shown) return null
  return <History projectId={projectId} />
}

function History({ projectId }: { projectId: number }) {
  const t = useT().proposals
  const headingId = React.useId()
  const [status, setStatus] = React.useState<EndedProposalStatus>('settled')
  const [origin, setOrigin] = React.useState<ProposalOrigin | undefined>(undefined)
  const [page, setPage] = React.useState(1)
  const history = useProposalHistory(projectId, { status, origin, page }, true)
  const { kept } = useKept()
  const meta = history.data?.meta
  // A proposal decided during this visit is still shown in "To review": not twice.
  const listed = history.data?.data.filter((proposal) => !kept.includes(proposal.id)) ?? []
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <SectionHeading id={headingId} title={t.history.title} hint={t.history.hint} />
      <div className="flex flex-wrap gap-2">
        <FilterSelect
          label={t.history.status}
          value={status}
          options={ENDED_PROPOSAL_STATUSES.map((value) => ({
            value,
            label: t.history.statuses[value],
          }))}
          onChange={(value) => {
            setStatus(value as EndedProposalStatus)
            setPage(1)
          }}
        />
        <FilterSelect
          label={t.history.origin}
          value={origin ?? ALL}
          options={[
            { value: ALL, label: t.history.allOrigins },
            ...PROPOSAL_ORIGINS.map((value) => ({ value, label: t.history.origins[value] })),
          ]}
          onChange={(value) => {
            setOrigin(value === ALL ? undefined : (value as ProposalOrigin))
            setPage(1)
          }}
        />
      </div>
      <Loaded query={history}>
        {() =>
          listed.length ? (
            <HistoryCards projectId={projectId} proposals={listed} />
          ) : (
            <p className="m-0 text-[14px] text-muted-foreground">{t.history.empty}</p>
          )
        }
      </Loaded>
      {meta && meta.lastPage > 1 && (
        <Pages page={meta.page} lastPage={meta.lastPage} onPage={setPage} />
      )}
    </section>
  )
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function Pages({
  page,
  lastPage,
  onPage,
}: {
  page: number
  lastPage: number
  onPage: (page: number) => void
}) {
  const t = useT().proposals
  const pagination = useCoreloomI18n().messages.pagination
  return (
    <nav aria-label={pagination.label} className="flex items-center gap-3">
      <Button
        variant="outline"
        size="sm"
        disabled={page <= 1}
        onClick={() => {
          onPage(page - 1)
        }}
      >
        {pagination.previous}
      </Button>
      <span className="text-[13px] text-muted-foreground">{t.history.page(page, lastPage)}</span>
      <Button
        variant="outline"
        size="sm"
        disabled={page >= lastPage}
        onClick={() => {
          onPage(page + 1)
        }}
      >
        {pagination.next}
      </Button>
    </nav>
  )
}

/** The ended proposals of a page, read only but for "Propose again". */
function HistoryCards({ projectId, proposals }: { projectId: number; proposals: Proposal[] }) {
  const reads = useReviewReads(projectId, false)
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {proposals.map((proposal) => (
        <li key={proposal.id}>
          <HistoryCard projectId={projectId} proposal={proposal} reads={reads} />
        </li>
      ))}
    </ul>
  )
}

/**
 * One ended proposal. "Propose again" resolves only once this card renders the refusal lifted
 * (`resendShown`), at most the bounded wait of `useWhenRendered`: the card settles focus when the
 * promise resolves, and the button it would focus goes away with the next render otherwise.
 */
function HistoryCard({
  projectId,
  proposal,
  reads,
}: {
  projectId: number
  proposal: Proposal
  reads: ReviewReads
}) {
  const messages = useT()
  const t = messages.proposals
  const proposeAgain = useProposeAgain(projectId)
  const shown = useWhenRendered(proposal)
  const context = reads.context(proposal)

  const onProposeAgain = async (operation: ChangeOperation) => {
    const item = proposal.items.find((candidate) => String(candidate.id) === operation.id)
    if (!item) return
    try {
      await proposeAgain.mutateAsync(item.id)
    } catch (error) {
      toast.error(proposalErrorMessage(error, t, messages.model))
      throw error
    }
    await shown((now) => resendShown(now, item.id))
  }

  return (
    <ChangeProposalCard
      author={authorLine(proposal, t)}
      date={proposal.createdAt}
      summary={proposal.summary}
      operations={proposal.items.map((item) => ({
        ...cardOperation(item, context),
        diff: <OperationDiff item={item} name={context.name} />,
      }))}
      onProposeAgain={onProposeAgain}
    />
  )
}

// ── Element sheet ───────────────────────────────────────────────────────────────────────────────

/**
 * The pending operations about one element (its target, or a key they name), one card per
 * proposal, reviewed there as in "To review"; an operation decided here stays shown until the
 * sheet is left, so the card keeps focus and says what happened. Nothing while none waits or a
 * flag is off.
 */
export function ElementProposals({
  projectId,
  element,
  renderSection,
}: {
  projectId: number
  element: { id: number; key: string }
  /** The sheet's own section, around the cards. */
  renderSection: (children: React.ReactNode) => React.ReactNode
}) {
  const shown = useProposalsShown()
  const pending = usePendingProposals(projectId, shown)
  const { proposals, decided, onDecide, release } = useShownProposals(projectId, pending.data?.data)
  if (!shown || !pending.data) return null
  const only = (item: ProposalItem) =>
    (item.status === 'pending' || decided.has(item.id)) && concernsElement(item, element)
  const about = proposals.filter((proposal) => proposal.items.some(only))
  if (about.length === 0) return null
  return renderSection(
    <ElementCards
      projectId={projectId}
      proposals={about}
      only={only}
      onDecide={onDecide}
      release={release}
    />,
  )
}

function ElementCards({
  projectId,
  proposals,
  only,
  onDecide,
  release,
}: {
  projectId: number
  proposals: Proposal[]
  only: (item: ProposalItem) => boolean
  onDecide: (proposalId: number, itemIds: readonly number[]) => void
  release: (proposalId: number) => void
}) {
  const reads = useReviewReads(projectId, hasPendingViewOps(proposals))
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {proposals.map((proposal) => (
        <li key={proposal.id} onBlur={releaseOnLeave(proposal, release)}>
          <ReviewCard
            projectId={projectId}
            proposal={proposal}
            reads={reads}
            only={only}
            onDecide={onDecide}
          />
        </li>
      ))}
    </ul>
  )
}
