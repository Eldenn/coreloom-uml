// The Rules view: what a run found in the code that no requirement states, by business module. The
// owner searches, filters, folds and selects, then accepts (each becomes a requirement) or deletes
// the selection. Nothing acts on a rule the filters hide.
import type { UseQueryResult } from '@tanstack/react-query'
import * as React from 'react'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { AiRunProgress } from '@/design/ai-run-progress'
import { ReadCode } from '@/design/code-rules'
import { type DesignFilter, DesignFilters } from '@/design/design-filters'
import { ModuleRow, RowCheckbox, type RuleGroup, RuleRow } from '@/design/rule-rows'
import { RuleSelectionBar } from '@/design/rule-selection-bar'
import { RuleSheet } from '@/design/rule-sheet'
import { useRowFocus } from '@/design/use-row-focus'
import { ListState, NoRow, Note, ViewHeader } from '@/design/view-parts'
import { WindowList } from '@/design/window-list'
import { type AiRun, isActiveRun } from '@/lib/ai-runs'
import { useCodeMaps } from '@/lib/code-maps'
import { type RuleProposal, useRuleModules } from '@/lib/code-rule-passes'
import { rulesByModule } from '@/lib/code-rules'
import { DESIGN_LIMITS } from '@/lib/design-records'
import {
  checkedState,
  type DesignSearch,
  filterRules,
  keepVisible,
  NO_FILTER,
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_PRIORITIES,
  roomLeft,
  toggleRange,
} from '@/lib/design-views'
import { useStoredProvider } from '@/lib/llm-provider'
import { useT } from '@/lib/locale'
import { cn } from '@/lib/utils'

/** A line of the list: a module's heading or one of its rules. */
type Row = { kind: 'module'; group: RuleGroup } | { kind: 'rule'; rule: RuleProposal }

const NONE: ReadonlySet<number> = new Set()

export function RulesView({
  projectId,
  search,
  onSearch,
  rules,
  held,
  run,
  blocked,
}: {
  projectId: number
  search: DesignSearch
  onSearch: (change: Partial<DesignSearch>) => void
  rules: UseQueryResult<RuleProposal[]>
  /** How many requirements the project holds; undefined until they are read. */
  held: number | undefined
  /** The newest run that read the code, if any. */
  run: AiRun | undefined
  /** The verdicts' review waits or runs: one run at a time per project. */
  blocked: boolean
}) {
  const t = useT()
  const provider = useStoredProvider()
  const focus = useRowFocus()
  // With no provider the modules are not read: the rules show under their modules' keys.
  const modules = useRuleModules(projectId, provider, null).data?.modules ?? []

  return (
    <section aria-label={t.codeRules.title} className="flex flex-col gap-4">
      <ViewHeader
        title={t.codeRules.title}
        description={t.codeRules.viewDescription}
        titleRef={focus.titleRef}
      >
        <ReadCode
          projectId={projectId}
          provider={provider}
          active={isActiveRun(run)}
          blocked={blocked}
          onStarted={() => {
            focus.titleRef.current?.focus()
          }}
        />
      </ViewHeader>
      {!provider && <Note>{t.codeRules.noProvider}</Note>}
      {blocked && <Note>{t.codeRules.otherRunRunning}</Note>}
      {run && <AiRunProgress run={run} label={t.codeRules.progressLabel} />}
      <ListState query={rules} failed={t.codeRules.listFailed}>
        {(all) =>
          all.length === 0 ? (
            <NoRow title={t.codeRules.empty} />
          ) : (
            <RulesToSort
              projectId={projectId}
              search={search}
              onSearch={onSearch}
              groups={rulesByModule(all, modules)}
              held={held}
              focus={focus}
            />
          )
        }
      </ListState>
    </section>
  )
}

function useFields(groups: readonly RuleGroup[]): DesignFilter[] {
  const t = useT()
  return [
    {
      name: 'module',
      label: t.codeRules.module,
      options: groups.map((group) => ({ value: group.key, label: group.name })),
    },
    {
      name: 'category',
      label: t.design.category,
      options: REQUIREMENT_CATEGORIES.map((value) => ({
        value,
        label: t.design.categories[value],
      })),
    },
    {
      name: 'priority',
      label: t.design.priority,
      options: REQUIREMENT_PRIORITIES.map((value) => ({
        value,
        label: t.design.priorities[value],
      })),
    },
  ]
}

/** What the owner ticked among `visible`, and the ways to change it. */
function useSelection(visible: readonly number[], unfolded: readonly number[]) {
  const [ticked, setTicked] = React.useState(NONE)
  const [anchor, setAnchor] = React.useState<number | null>(null)
  const selected = keepVisible(ticked, visible)
  // Hidden by a filter, a rule leaves for good: it would come back selected once the filter goes.
  if (selected.size < ticked.size) setTicked(selected)
  const some = selected.size > 0

  // Escape empties the selection from anywhere but a field; what is open closes first.
  React.useEffect(() => {
    if (!some) return
    const clear = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('input, [role="dialog"]')) return
      setTicked(NONE)
    }
    window.addEventListener('keydown', clear)
    return () => {
      window.removeEventListener('keydown', clear)
    }
  }, [some])

  return {
    selected,
    clear: () => {
      setTicked(NONE)
    },
    drop: (ids: readonly number[]) => {
      setTicked((now) => new Set([...now].filter((id) => !ids.includes(id))))
    },
    toggleAll: (ids: readonly number[], on: boolean) => {
      setAnchor(null)
      setTicked(
        on
          ? new Set([...selected, ...ids])
          : keepVisible(
              selected,
              visible.filter((id) => !ids.includes(id)),
            ),
      )
    },
    /** One rule, or every one shown from the last ticked to it (`range`). */
    toggle: (id: number, range: boolean) => {
      setTicked(
        toggleRange(selected, unfolded, { from: range ? anchor : null, to: id }, !selected.has(id)),
      )
      setAnchor(id)
    },
  }
}

/** Whether a rule was read at another commit than the newest ready map's. */
function useOlderThanMap(projectId: number) {
  const newest = useCodeMaps(projectId).data?.find((map) => map.status === 'ready')?.commitSha
  return (rule: RuleProposal) => newest != null && rule.commit !== newest
}

/** The modules with a rule the filters show, without the others. */
const filteredGroups = (groups: readonly RuleGroup[], search: DesignSearch): RuleGroup[] =>
  groups
    .map((group) => ({ ...group, rules: filterRules(group.rules, search) }))
    .filter((group) => group.rules.length > 0)

/** Each module's heading, then its rules unless it is folded. */
const rowsOf = (groups: readonly RuleGroup[], folded: ReadonlySet<string>): Row[] =>
  groups.flatMap((group): Row[] => [
    { kind: 'module', group },
    ...(folded.has(group.key) ? [] : group.rules.map((rule) => ({ kind: 'rule' as const, rule }))),
  ])

function RulesToSort({
  projectId,
  search,
  onSearch,
  groups,
  held,
  focus,
}: {
  projectId: number
  search: DesignSearch
  onSearch: (change: Partial<DesignSearch>) => void
  /** Every rule waiting, by module. */
  groups: readonly RuleGroup[]
  held: number | undefined
  focus: ReturnType<typeof useRowFocus>
}) {
  const t = useT()
  const noteId = React.useId()
  const [folded, setFolded] = React.useState<ReadonlySet<string>>(() => new Set())
  const fields = useFields(groups)
  const { listRef, titleRef, markRemoved, onSheetClosed, onRowGone, onRecordGone } = focus
  const isOlder = useOlderThanMap(projectId)

  const all = groups.flatMap((group) => group.rules)
  const shownGroups = filteredGroups(groups, search)
  const shown = shownGroups.flatMap((group) => group.rules)
  const rows = rowsOf(shownGroups, folded)
  const visible = shown.map((rule) => rule.id)
  const selection = useSelection(
    visible,
    rows.flatMap((row) => (row.kind === 'rule' ? [row.rule.id] : [])),
  )
  const { selected } = selection
  const placeOf = (id: number) => rows.findIndex((row) => row.kind === 'rule' && row.rule.id === id)
  const open = all.find((rule) => rule.id === search.item)
  const room = held === undefined ? null : roomLeft(held, DESIGN_LIMITS.requirementsPerProject)

  /** The place of the first of `ids` in the list, or of its module while it is folded. */
  const firstPlace = (ids: readonly number[]) =>
    rows.findIndex((row) =>
      row.kind === 'rule'
        ? ids.includes(row.rule.id)
        : folded.has(row.group.key) && row.group.rules.some((rule) => ids.includes(rule.id)),
    )

  return (
    // Room under the last row for the selection bar and the assistant's button.
    <div className={cn('flex flex-col', selected.size > 0 ? 'pb-52 md:pb-24' : 'pb-16')}>
      <p id={noteId} className="m-0 max-w-3xl pb-2 text-[13px] text-muted-foreground">
        {t.codeRules.opinion}
      </p>
      <DesignFilters
        search={search}
        onSearch={onSearch}
        searchLabel={t.codeRules.search}
        fields={fields}
        shown={shown.length}
        total={all.length}
      />
      {shown.length === 0 ? (
        <div className="pt-4">
          <NoRow
            title={t.design.noMatch}
            onClear={() => {
              onSearch(NO_FILTER)
              titleRef.current?.focus()
            }}
          />
        </div>
      ) : (
        <>
          <ListControls
            ids={visible}
            selected={selected}
            allFolded={shownGroups.every((group) => folded.has(group.key))}
            onToggle={selection.toggleAll}
            onFold={(fold) => {
              setFolded(new Set(fold ? groups.map((group) => group.key) : []))
            }}
          />
          {/* Before the list: from the keyboard it is a step from "select all", not 500 rows away. */}
          <RuleSelectionBar
            projectId={projectId}
            rules={shown.filter((rule) => selected.has(rule.id))}
            room={room}
            noteId={noteId}
            onClear={() => {
              onRowGone(firstPlace([...selected]))
              selection.clear()
            }}
            onHandled={(ids) => {
              onRowGone(firstPlace(ids))
              selection.drop(ids)
            }}
          />
          <WindowList
            ref={listRef}
            aria-label={t.codeRules.title}
            items={rows}
            getKey={(row) => (row.kind === 'module' ? row.group.key : row.rule.id)}
            estimateSize={() => 41}
            renderItem={(row) =>
              row.kind === 'module' ? (
                <ModuleRow
                  group={row.group}
                  folded={folded.has(row.group.key)}
                  selected={selected}
                  onFold={() => {
                    setFolded(toggled(folded, row.group.key))
                  }}
                  onToggle={selection.toggleAll}
                />
              ) : (
                <RuleRow
                  rule={row.rule}
                  older={isOlder(row.rule)}
                  checked={selected.has(row.rule.id)}
                  onToggle={(range) => {
                    selection.toggle(row.rule.id, range)
                  }}
                  onOpen={() => {
                    onSearch({ item: row.rule.id })
                  }}
                />
              )
            }
          />
        </>
      )}
      <RuleSheet
        projectId={projectId}
        rule={open}
        moduleName={
          groups.find((group) => group.key === open?.moduleKey)?.name ?? open?.moduleKey ?? ''
        }
        older={open !== undefined && isOlder(open)}
        full={room === 0}
        noteId={noteId}
        onLeaving={(rule) => {
          markRemoved(placeOf(rule.id))
        }}
        onHandled={(rule) => {
          onSearch({ item: undefined })
          onRecordGone(placeOf(rule.id))
        }}
        onClose={() => {
          onSearch({ item: undefined })
        }}
        onClosed={(rule) => {
          onSheetClosed(placeOf(rule.id))
        }}
      />
    </div>
  )
}

const toggled = (keys: ReadonlySet<string>, key: string): ReadonlySet<string> => {
  const next = new Set(keys)
  if (!next.delete(key)) next.add(key)
  return next
}

/** Above the list: every rule shown at once, and every module folded or not. */
function ListControls({
  ids,
  selected,
  allFolded,
  onToggle,
  onFold,
}: {
  ids: readonly number[]
  selected: ReadonlySet<number>
  allFolded: boolean
  onToggle: (ids: readonly number[], on: boolean) => void
  onFold: (fold: boolean) => void
}) {
  const t = useT().codeRules
  const id = React.useId()
  const checked = checkedState(ids, selected)
  return (
    <div className="flex min-h-11 items-center gap-3 border-b border-border px-2">
      <RowCheckbox
        id={id}
        checked={checked}
        aria-label={t.selectAll(ids.length)}
        onClick={() => {
          onToggle(ids, checked !== true)
        }}
      />
      <Label htmlFor={id} className="min-w-0 flex-1 py-2 text-[13px] font-normal">
        {t.selectAll(ids.length)}
      </Label>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          onFold(!allFolded)
        }}
      >
        {allFolded ? t.unfoldAll : t.foldAll}
      </Button>
    </div>
  )
}
