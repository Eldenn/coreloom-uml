// A view's search and filters, kept in the address and under the header while the page scrolls.
import * as React from 'react'

import { SearchInput } from '@/components/ui/input-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { type DesignSearch, designSearchSchema } from '@/lib/design-views'
import { useT } from '@/lib/locale'
import { cn } from '@/lib/utils'

export interface DesignFilter {
  name: 'category' | 'priority' | 'status' | 'verdict' | 'module'
  label: string
  options: readonly { value: string; label: string }[]
}

export function DesignFilters({
  search,
  onSearch,
  searchLabel,
  fields,
  shown,
  total,
  trailing,
}: {
  search: DesignSearch
  onSearch: (change: Partial<DesignSearch>) => void
  searchLabel: string
  fields: readonly DesignFilter[]
  /** How many records the filters show, of how many: said while they hide some. */
  shown: number
  total: number
  /** The view's own action, at the end of the bar. */
  trailing?: React.ReactNode
}) {
  const t = useT().design
  const topRef = React.useRef<HTMLDivElement>(null)
  // What is being typed: the address follows a moment later, and a field bound to it would lose
  // the caret. Forgotten once the field is left, when the address holds the same.
  const [typed, setTyped] = React.useState<string | null>(null)

  const change = (next: Partial<DesignSearch>) => {
    // Filtered from the middle of the list, the results show from the first.
    const top = topRef.current
    if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView()
    onSearch(next)
  }

  return (
    <>
      <div ref={topRef} aria-hidden className="absolute scroll-mt-14" />
      <div
        role="search"
        aria-label={t.filters}
        className="sticky top-14 z-(--z-dropdown) flex flex-wrap items-center gap-2 border-b border-border bg-background py-2.5"
      >
        <SearchInput
          className="h-8 min-w-0 flex-1 md:max-w-64"
          aria-label={searchLabel}
          placeholder={searchLabel}
          value={typed ?? search.q ?? ''}
          onValueChange={(value) => {
            setTyped(value)
            change({ q: value === '' ? undefined : value })
          }}
          onBlur={() => {
            setTyped(null)
          }}
        />
        <div className="order-2 flex basis-full flex-wrap gap-2 md:order-none md:basis-auto">
          {fields.map((field) => (
            <FilterSelect
              key={field.name}
              field={field}
              value={search[field.name]}
              onChange={change}
            />
          ))}
        </div>
        <p
          role="status"
          className="m-0 text-[13px] text-muted-foreground tabular-nums empty:absolute"
        >
          {shown < total && t.shownOf(shown, total)}
        </p>
        {trailing !== undefined && (
          <div className="ml-auto flex items-center gap-2">{trailing}</div>
        )}
      </div>
    </>
  )
}

function FilterSelect({
  field,
  value,
  onChange,
}: {
  field: DesignFilter
  value: string | undefined
  onChange: (change: Partial<DesignSearch>) => void
}) {
  const t = useT().design
  // An address may name a value no longer offered (a module gone from the map): shown as it is.
  const label = field.options.find((option) => option.value === value)?.label ?? value
  return (
    <Select
      value={value ?? ''}
      onValueChange={(next) => {
        onChange(designSearchSchema.parse({ [field.name]: next }))
      }}
    >
      <SelectTrigger
        size="sm"
        // On a phone, a filter with a value takes the room to show it.
        className={cn(
          'min-w-0 flex-1 md:w-40 md:flex-none',
          label === undefined ? 'basis-24' : 'basis-40',
        )}
        aria-label={label === undefined ? field.label : `${field.label}: ${label}`}
        clearLabel={t.clearFilter(field.label)}
        onClear={() => {
          onChange({ [field.name]: undefined })
        }}
      >
        <SelectValue placeholder={field.label}>{label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {field.options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
