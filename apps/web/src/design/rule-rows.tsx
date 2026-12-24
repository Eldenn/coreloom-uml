// The rows of the Rules view: a module's heading, which folds its rules, and a rule. Each has its
// checkbox; the rest of the row folds the module or opens the rule.
import { ChevronDownIcon, TriangleAlertIcon } from 'lucide-react'
import type * as React from 'react'

import { Checkbox } from '@/components/ui/checkbox'
import { RowButton } from '@/design/view-parts'
import type { RuleProposal } from '@/lib/code-rule-passes'
import { checkedState } from '@/lib/design-views'
import { useT } from '@/lib/locale'
import { proposalRisks } from '@/lib/requirement-extraction'
import { cn } from '@/lib/utils'

export interface RuleGroup {
  key: string
  name: string
  rules: readonly RuleProposal[]
}

/** A checkbox above the control stretched over its row, wide enough for a finger. */
export function RowCheckbox({
  className,
  ...props
}: Pick<React.ComponentProps<typeof Checkbox>, 'id' | 'checked' | 'className' | 'onClick'> & {
  'aria-label': string
}) {
  return (
    <Checkbox
      className={cn('relative z-1 after:absolute after:-inset-3', className)}
      // Shift and a click take a range of rows, not the text between them.
      onMouseDown={(event) => {
        if (event.shiftKey) event.preventDefault()
      }}
      {...props}
    />
  )
}

export function ModuleRow({
  group,
  folded,
  selected,
  onFold,
  onToggle,
}: {
  group: RuleGroup
  folded: boolean
  selected: ReadonlySet<number>
  onFold: () => void
  /** Ticks or unticks all its rules. */
  onToggle: (ids: readonly number[], on: boolean) => void
}) {
  const t = useT().codeRules
  const ids = group.rules.map((rule) => rule.id)
  const checked = checkedState(ids, selected)
  return (
    <div className="relative flex items-center gap-3 border-b border-border bg-surface px-2 py-2.5 leading-5 hover:bg-accent/50">
      <RowCheckbox
        checked={checked}
        aria-label={t.selectModule(group.name)}
        onClick={() => {
          onToggle(ids, checked !== true)
        }}
      />
      <h3 className="m-0 min-w-0 flex-1 text-[14px] font-semibold text-foreground">
        <button
          type="button"
          aria-expanded={!folded}
          className="flex w-full cursor-pointer items-center gap-2 text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-inset focus-visible:after:ring-ring"
          onClick={onFold}
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform duration-fast',
              folded && '-rotate-90',
            )}
          />
          <span className="min-w-0 break-words">{t.moduleRules(group.name, ids.length)}</span>
        </button>
      </h3>
      {/* Folded, a module still says what is selected in it. */}
      {folded && checked !== false && (
        <span className="text-[13px] text-muted-foreground tabular-nums">
          {t.selectedIn(ids.filter((id) => selected.has(id)).length)}
        </span>
      )}
    </div>
  )
}

export function RuleRow({
  rule,
  older,
  checked,
  onToggle,
  onOpen,
}: {
  rule: RuleProposal
  /** Read at another commit than the newest ready map's. */
  older: boolean
  checked: boolean
  onToggle: (range: boolean) => void
  onOpen: () => void
}) {
  const t = useT()
  // On a selected row the quiet colour lacks contrast.
  const quiet = checked ? 'text-fg-secondary' : 'text-muted-foreground'
  const risky = proposalRisks({ statement: rule.statement, measure: null }).length > 0
  return (
    <div
      className={cn(
        'relative flex items-start gap-3 border-b border-border-subtle px-2 py-2.5 leading-5 transition-colors duration-fast hover:bg-accent/50',
        checked && 'bg-primary-subtle hover:bg-primary-subtle',
      )}
    >
      <RowCheckbox
        checked={checked}
        aria-label={t.codeRules.selectRule(rule.statement)}
        onClick={(event) => {
          onToggle(event.shiftKey)
        }}
      />
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-4 gap-y-1 md:grid md:grid-cols-[6.5rem_7rem_minmax(0,1fr)_auto]">
        <span
          className={cn(
            'text-[13px]',
            rule.priority === 'must' ? 'font-medium text-fg-secondary' : quiet,
          )}
        >
          {t.design.priorities[rule.priority]}
        </span>
        <span className={cn('text-[13px]', quiet)}>{t.design.categories[rule.category]}</span>
        <div className="order-last basis-full md:order-none">
          <RowButton onClick={onOpen}>{rule.statement}</RowButton>
        </div>
        {(risky || older) && (
          <span className={cn('ml-auto flex items-center gap-3 text-[13px]', quiet)}>
            {risky && (
              <span className="flex items-center gap-1 text-warning">
                <TriangleAlertIcon aria-hidden className="size-3.5" /> {t.codeRules.risky}
              </span>
            )}
            {older && t.codeRules.older}
          </span>
        )}
      </div>
    </div>
  )
}
