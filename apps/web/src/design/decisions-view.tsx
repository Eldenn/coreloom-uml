// The Decisions view: one row each, its whole record in a side sheet. Those a coding agent proposed
// come first, marked, with Keep and Dismiss on the row: they count for nothing until then.
import type { UseQueryResult } from '@tanstack/react-query'
import { PlusIcon } from 'lucide-react'

import { Badge, BadgeDot } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DecisionSheet } from '@/design/decision-sheet'
import { DesignFilters } from '@/design/design-filters'
import { ProposalActions } from '@/design/proposal-actions'
import { useRowFocus } from '@/design/use-row-focus'
import { ListState, NoRow, RowButton, ViewHeader } from '@/design/view-parts'
import { WindowList } from '@/design/window-list'
import { awaitsReview, type Decision, type Requirement } from '@/lib/design-records'
import {
  DECISION_STATUSES,
  type DesignSearch,
  filterDecisions,
  NO_FILTER,
} from '@/lib/design-views'
import { useT } from '@/lib/locale'
import type { ProjectDiagram } from '@/lib/project-diagrams'
import { cn } from '@/lib/utils'

export function DecisionsView({
  projectId,
  search,
  onSearch,
  decisions,
  requirements,
  diagrams,
  onAdd,
  onEdit,
}: {
  projectId: number
  search: DesignSearch
  onSearch: (change: Partial<DesignSearch>) => void
  decisions: UseQueryResult<Decision[]>
  requirements: UseQueryResult<Requirement[]>
  diagrams: readonly ProjectDiagram[]
  onAdd: () => void
  onEdit: (decision: Decision) => void
}) {
  const t = useT().design
  const { listRef, titleRef, markRemoved, onSheetClosed, onRowGone, onRecordGone } = useRowFocus()
  const all = decisions.data ?? []
  const waiting = all.filter(awaitsReview)
  const shown = filterDecisions([...waiting, ...all.filter((item) => !awaitsReview(item))], search)
  const placeOf = (item: Decision) => shown.findIndex((row) => row.id === item.id)
  const open = all.find((item) => item.id === search.item)
  const replacedBy = (item: Decision | undefined) =>
    item && awaitsReview(item)
      ? all.find((other) => other.id === item.supersedesId)?.title
      : undefined

  return (
    <div className="flex flex-col gap-4">
      <ViewHeader title={t.decisions} description={t.decisionsDescription} titleRef={titleRef}>
        <Button variant="outline" size="sm" onClick={onAdd}>
          <PlusIcon aria-hidden /> {t.addDecision}
        </Button>
      </ViewHeader>
      {waiting.length > 0 && (
        <p className="m-0 max-w-prose text-[13px] text-muted-foreground">
          {t.agentProposalsDescription}
        </p>
      )}
      <ListState query={decisions}>
        {() =>
          all.length === 0 ? (
            <NoRow title={t.noDecision} />
          ) : (
            <div className="flex flex-col">
              <DesignFilters
                search={search}
                onSearch={onSearch}
                searchLabel={t.searchDecisions}
                fields={[
                  {
                    name: 'status',
                    label: t.status,
                    options: DECISION_STATUSES.map((value) => ({
                      value,
                      label: t.statuses[value],
                    })),
                  },
                ]}
                shown={shown.length}
                total={all.length}
              />
              {shown.length === 0 ? (
                <div className="pt-4">
                  <NoRow
                    title={t.noMatch}
                    onClear={() => {
                      onSearch(NO_FILTER)
                      titleRef.current?.focus()
                    }}
                  />
                </div>
              ) : (
                <WindowList
                  ref={listRef}
                  aria-label={t.decisions}
                  items={shown}
                  getKey={(item) => item.id}
                  estimateSize={() => 44}
                  renderItem={(item, index) => (
                    <DecisionRow
                      projectId={projectId}
                      decision={item}
                      replaces={replacedBy(item)}
                      actionsShown={waiting.length > 0}
                      onOpen={() => {
                        onSearch({ item: item.id })
                      }}
                      onReviewed={() => {
                        onRowGone(index)
                      }}
                    />
                  )}
                />
              )}
            </div>
          )
        }
      </ListState>
      <DecisionSheet
        projectId={projectId}
        decision={open}
        replaces={replacedBy(open)}
        requirements={requirements}
        diagrams={diagrams}
        onEdit={onEdit}
        onDelete={(item) => {
          markRemoved(placeOf(item))
        }}
        onHandled={(item) => {
          onSearch({ item: undefined })
          onRecordGone(placeOf(item))
        }}
        onClose={() => {
          onSearch({ item: undefined })
        }}
        onClosed={(item) => {
          onSheetClosed(placeOf(item))
        }}
      />
    </div>
  )
}

const STATUS_TONE = {
  proposed: 'text-warning',
  accepted: 'text-success',
  superseded: 'text-muted-foreground',
} as const

function DecisionRow({
  projectId,
  decision,
  replaces,
  actionsShown,
  onOpen,
  onReviewed,
}: {
  projectId: number
  decision: Decision
  replaces: string | undefined
  /** Some row has Keep and Dismiss: every row leaves their column free. */
  actionsShown: boolean
  onOpen: () => void
  onReviewed: () => void
}) {
  const t = useT().design
  const waiting = awaitsReview(decision)
  return (
    <div
      className={cn(
        'relative flex flex-wrap items-start gap-x-4 gap-y-1 border-b border-border-subtle px-2 py-2.5 leading-5 transition-colors duration-fast hover:bg-accent/50 md:grid',
        actionsShown
          ? 'md:grid-cols-[8rem_minmax(0,3fr)_minmax(0,2fr)_13rem]'
          : 'md:grid-cols-[8rem_minmax(0,3fr)_minmax(0,2fr)]',
      )}
    >
      {waiting ? (
        <Badge variant="outline" className="h-5">
          {t.fromAgent}
        </Badge>
      ) : (
        <span className="flex items-center gap-2 text-[13px] text-fg-secondary">
          <BadgeDot className={STATUS_TONE[decision.status]} />
          {t.statuses[decision.status]}
        </span>
      )}
      <div className="flex min-w-0 basis-full flex-col gap-0.5">
        <RowButton onClick={onOpen}>{decision.title}</RowButton>
        {replaces !== undefined && (
          <span className="text-[13px] text-muted-foreground">{t.wouldReplace(replaces)}</span>
        )}
      </div>
      <span className="min-w-0 truncate text-[13px] text-muted-foreground">
        {decision.chosen ?? t.notChosen}
      </span>
      {waiting && (
        <div className="relative z-1 ml-auto flex items-center gap-1 md:-my-1">
          <ProposalActions projectId={projectId} proposal={decision} onReviewed={onReviewed} />
        </div>
      )}
    </div>
  )
}
