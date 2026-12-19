'use client'

// Coreloom UI — CodeGraph list and search. The list view says what the graph shows, in text: every
// node in its groups, with its kind, status, badge, description and links, for screen readers and
// small screens. The search (⌘K / Ctrl+K, or the Search button) finds any node, even one inside a
// collapsed group.
import * as React from 'react'

import type { ResolvedKind } from '@/components/ui/code-graph-hooks'
import type { CodeGraphEdge, GraphIndex } from '@/components/ui/code-graph-model'
import { type CodeGraphStatuses, TONE_TEXT } from '@/components/ui/code-graph-parts'
import {
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { useCoreloomI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** Each node's links in text, both ways, by key. */
function useRelations(index: GraphIndex, edges: readonly CodeGraphEdge[]) {
  const t = useCoreloomI18n().messages.codeGraph
  return React.useMemo(() => {
    const out = new Map<string, string[]>()
    const add = (key: string, text: string) => {
      out.set(key, [...(out.get(key) ?? []), text])
    }
    const label = (key: string) => index.byKey.get(key)?.label ?? key
    for (const e of edges) {
      if (!index.byKey.has(e.from) || !index.byKey.has(e.to)) continue
      const count = Math.max(1, Math.trunc(e.count ?? 1))
      add(e.from, t.to(label(e.to), e.kind, count))
      add(e.to, t.from(label(e.from), e.kind, count))
    }
    return out
  }, [index, edges, t])
}

function CodeGraphList({
  index,
  edges,
  hiddenKinds,
  kindOf,
  statuses,
  selected,
  onSelect,
  onOpen,
  maxHeight,
}: {
  index: GraphIndex
  edges: readonly CodeGraphEdge[]
  hiddenKinds: ReadonlySet<string>
  kindOf: (kind: string) => ResolvedKind
  statuses: CodeGraphStatuses | undefined
  selected: string | null
  onSelect: (key: string) => void
  onOpen: ((key: string) => void) | undefined
  maxHeight: number
}) {
  const t = useCoreloomI18n().messages.codeGraph
  const relations = useRelations(index, edges)
  const baseId = React.useId()

  const item = (key: string): React.ReactNode => {
    const node = index.byKey.get(key)
    if (!node || hiddenKinds.has(node.kind)) return null
    const kind = kindOf(node.kind)
    const status = node.status === undefined ? undefined : statuses?.[node.status]
    const links = relations.get(key) ?? []
    const children = (index.children.get(key) ?? []).map(item).filter(Boolean)
    const isSelected = selected === key
    const textId = `${baseId}-${key}`
    return (
      <li key={key} className="flex flex-col gap-1">
        <div
          className={cn(
            'flex items-start gap-2 rounded-md px-2 py-1.5',
            isSelected ? 'bg-primary-subtle' : 'hover:bg-accent/60',
          )}
        >
          <kind.icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="m-0 text-[13px] text-foreground">
              <button
                type="button"
                aria-pressed={isSelected}
                aria-describedby={textId}
                onClick={() => {
                  onSelect(key)
                }}
                className="cursor-pointer rounded-sm font-semibold outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring"
              >
                {node.label}
              </button>
              <span className="text-fg-secondary">{` · ${kind.label}`}</span>
              {status ? (
                <span
                  className={cn('font-medium', TONE_TEXT[status.tone])}
                >{` · ${status.label}`}</span>
              ) : null}
              {node.badge ? <span className="text-fg-secondary">{` · ${node.badge}`}</span> : null}
            </p>
            <div id={textId} className="flex flex-col gap-0.5 text-[12.5px] text-fg-secondary">
              {node.description ? <p className="m-0">{node.description}</p> : null}
              {links.length ? <p className="m-0">{links.join('; ')}</p> : null}
            </div>
          </div>
          {onOpen ? (
            <button
              type="button"
              aria-label={`${t.open} ${node.label}`}
              onClick={() => {
                onOpen(key)
              }}
              className="shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-[12.5px] text-primary-text outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring"
            >
              {t.open}
            </button>
          ) : null}
        </div>
        {children.length ? (
          <ul
            aria-label={node.label}
            className="m-0 ml-4 flex list-none flex-col gap-1 border-l border-border-subtle p-0 pl-2"
          >
            {children}
          </ul>
        ) : null}
      </li>
    )
  }

  return (
    <div className="overflow-auto p-3" style={{ maxHeight }}>
      <ul aria-label={t.label} className="m-0 flex list-none flex-col gap-1 p-0">
        {index.roots.map(item)}
      </ul>
    </div>
  )
}

function CodeGraphSearch({
  open,
  onOpenChange,
  index,
  hiddenKinds,
  kindOf,
  onPick,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  index: GraphIndex
  hiddenKinds: ReadonlySet<string>
  kindOf: (kind: string) => ResolvedKind
  onPick: (key: string) => void
}) {
  const t = useCoreloomI18n().messages.codeGraph
  const parentOf = React.useMemo(() => {
    const map = new Map<string, string>()
    for (const [parent, list] of index.children) for (const child of list) map.set(child, parent)
    return map
  }, [index])
  const nodes = [...index.byKey.values()].filter((n) => !hiddenKinds.has(n.kind))
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t.searchTitle}
      description={t.searchDescription}
    >
      <CommandInput placeholder={t.searchPlaceholder} />
      <CommandList>
        <CommandEmpty>{t.searchEmpty}</CommandEmpty>
        {open
          ? nodes.map((node) => {
              const kind = kindOf(node.kind)
              const parent = parentOf.get(node.key)
              const where = parent === undefined ? undefined : index.byKey.get(parent)?.label
              return (
                <CommandItem
                  key={node.key}
                  value={`${node.label} ${kind.label} ${node.key}`}
                  onSelect={() => {
                    onPick(node.key)
                  }}
                >
                  <kind.icon aria-hidden className="text-muted-foreground" />
                  <span className="truncate">{node.label}</span>
                  <span className="ml-auto truncate text-[12px] text-muted-foreground">
                    {where ? `${kind.label} · ${t.inGroup(where)}` : kind.label}
                  </span>
                </CommandItem>
              )
            })
          : null}
      </CommandList>
    </CommandDialog>
  )
}

export { CodeGraphList, CodeGraphSearch }
