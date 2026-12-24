// The Requirements view: one row each, searched and filtered, its whole record in a side sheet.
import type { UseQueryResult } from '@tanstack/react-query'
import { PlusIcon } from 'lucide-react'

import { BadgeDot } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DesignBrief } from '@/design/design-brief'
import { type DesignFilter, DesignFilters } from '@/design/design-filters'
import { RequirementExtraction } from '@/design/requirement-extraction'
import { RequirementSheet } from '@/design/requirement-sheet'
import { useRowFocus } from '@/design/use-row-focus'
import { ListState, NoRow, RowButton, ViewHeader } from '@/design/view-parts'
import { WindowList } from '@/design/window-list'
import type { Requirement } from '@/lib/design-records'
import {
  type DesignSearch,
  filterRequirements,
  NO_FILTER,
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_PRIORITIES,
  VERDICT_STATES,
  verdictStates,
} from '@/lib/design-views'
import { useT } from '@/lib/locale'
import { VERDICT_TONE } from '@/lib/requirement-review'
import type { RequirementVerdict } from '@/lib/requirement-verdicts'
import { cn } from '@/lib/utils'

export function RequirementsView({
  projectId,
  search,
  onSearch,
  requirements,
  verdicts,
  runActive,
  onAdd,
  onEdit,
}: {
  projectId: number
  search: DesignSearch
  onSearch: (change: Partial<DesignSearch>) => void
  requirements: UseQueryResult<Requirement[]>
  /** Null while links and verdicts are off. */
  verdicts: UseQueryResult<RequirementVerdict[]> | null
  /** A run of the project waits or runs: nothing can be judged again meanwhile. */
  runActive: boolean
  onAdd: () => void
  onEdit: (requirement: Requirement) => void
}) {
  const t = useT().design
  const tLayer = useT().specLayer
  const tVerdicts = useT().requirementVerdicts
  const { listRef, titleRef, markRemoved, onSheetClosed, onRecordGone } = useRowFocus()
  const current = verdicts?.data
  const all = requirements.data ?? []
  const shown = filterRequirements(all, search, current ? verdictStates(current) : null)
  // Until the verdicts are read, nothing can be said to be judged, or not.
  const verdictsUnread = verdicts !== null && current === undefined
  const filterWaits = verdictsUnread && search.verdict !== undefined
  const placeOf = (item: Requirement) => shown.findIndex((row) => row.id === item.id)
  const judged = new Map((current ?? []).map((verdict) => [verdict.requirementId, verdict]))

  const fields: DesignFilter[] = [
    {
      name: 'category',
      label: t.category,
      options: REQUIREMENT_CATEGORIES.map((value) => ({ value, label: t.categories[value] })),
    },
    {
      name: 'priority',
      label: t.priority,
      options: REQUIREMENT_PRIORITIES.map((value) => ({ value, label: t.priorities[value] })),
    },
  ]
  if (verdicts)
    fields.push({
      name: 'verdict',
      label: tLayer.verdict,
      options: VERDICT_STATES.map((value) => ({ value, label: tLayer.states[value] })),
    })

  return (
    <div className="flex flex-col gap-4">
      <ViewHeader
        title={t.requirements}
        description={t.requirementsDescription}
        titleRef={titleRef}
      >
        <DesignBrief projectId={projectId} />
        <RequirementExtraction projectId={projectId} />
        <Button variant="outline" size="sm" onClick={onAdd}>
          <PlusIcon aria-hidden /> {t.addRequirement}
        </Button>
      </ViewHeader>
      <ListState query={requirements}>
        {() =>
          all.length === 0 ? (
            <NoRow title={t.noRequirement} />
          ) : (
            <div className="flex flex-col">
              <DesignFilters
                search={search}
                onSearch={onSearch}
                searchLabel={t.searchRequirements}
                fields={fields}
                shown={shown.length}
                total={all.length}
              />
              {verdictsUnread && (filterWaits || verdicts.isError) && (
                <div className="py-4">
                  <ListState query={verdicts} failed={tVerdicts.verdictsFailed}>
                    {() => null}
                  </ListState>
                </div>
              )}
              {!filterWaits && shown.length === 0 && (
                <div className="pt-4">
                  <NoRow
                    title={t.noMatch}
                    onClear={() => {
                      onSearch(NO_FILTER)
                      titleRef.current?.focus()
                    }}
                  />
                </div>
              )}
              {!filterWaits && shown.length > 0 && (
                <WindowList
                  ref={listRef}
                  aria-label={t.requirements}
                  items={shown}
                  getKey={(item) => item.id}
                  estimateSize={() => 44}
                  renderItem={(item) => (
                    <RequirementRow
                      requirement={item}
                      verdict={judged.get(item.id)}
                      // No column of blanks before the first verdict.
                      verdictShown={judged.size > 0}
                      onOpen={() => {
                        onSearch({ item: item.id })
                      }}
                    />
                  )}
                />
              )}
            </div>
          )
        }
      </ListState>
      <RequirementSheet
        projectId={projectId}
        requirement={all.find((item) => item.id === search.item)}
        verdicts={verdicts}
        runActive={runActive}
        onEdit={onEdit}
        onDelete={(item) => {
          markRemoved(placeOf(item))
        }}
        onDeleted={(item) => {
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

function RequirementRow({
  requirement,
  verdict,
  verdictShown,
  onOpen,
}: {
  requirement: Requirement
  verdict: RequirementVerdict | undefined
  verdictShown: boolean
  onOpen: () => void
}) {
  const t = useT()
  return (
    <div
      className={cn(
        'relative flex flex-wrap items-start gap-x-4 gap-y-1 border-b border-border-subtle px-2 py-2.5 leading-5 transition-colors duration-fast hover:bg-accent/50 md:grid',
        verdictShown
          ? 'md:grid-cols-[6.5rem_7rem_minmax(0,1fr)_10rem]'
          : 'md:grid-cols-[6.5rem_7rem_minmax(0,1fr)]',
      )}
    >
      <span
        className={cn(
          'text-[13px]',
          requirement.priority === 'must'
            ? 'font-medium text-fg-secondary'
            : 'text-muted-foreground',
        )}
      >
        {t.design.priorities[requirement.priority]}
      </span>
      <span className="text-[13px] text-muted-foreground">
        {t.design.categories[requirement.category]}
      </span>
      <div className="order-last basis-full md:order-none">
        <RowButton onClick={onOpen}>{requirement.statement}</RowButton>
      </div>
      {verdictShown && (
        <span className="ml-auto flex items-center gap-2 text-[13px] text-fg-secondary md:ml-0">
          {verdict && (
            <>
              <BadgeDot className={VERDICT_TONE[verdict.verdict]} />
              {t.requirementVerdicts.verdictValues[verdict.verdict]}
              {verdict.stale && <span className="text-warning">{t.requirementVerdicts.stale}</span>}
            </>
          )}
        </span>
      )}
    </div>
  )
}
