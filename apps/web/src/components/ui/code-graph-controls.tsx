'use client'

// Coreloom UI — CodeGraph controls. The bar above the graph (graph or list, search, kinds shown,
// status colours, full screen), the canvas buttons (zoom, fit), the legend of the status layer and
// the panel of the selected node (open it, show its links only, expand or collapse it).
import { Panel, useReactFlow } from '@xyflow/react'
import {
  ExpandIcon as FullscreenIcon,
  FilterIcon,
  ListIcon,
  MaximizeIcon,
  NetworkIcon,
  PaletteIcon,
  SearchIcon,
  ShrinkIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from 'lucide-react'
import * as React from 'react'

import { Button } from '@/components/ui/button'
import type { CodeGraphNode } from '@/components/ui/code-graph-model'
import {
  type CodeGraphStatuses,
  type CodeGraphTone,
  TONE_NODE,
  TONE_TEXT,
} from '@/components/ui/code-graph-parts'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useCoreloomI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'

type CodeGraphView = 'graph' | 'list'

interface Fullscreen {
  supported: boolean
  active: boolean
  toggle: () => void
}

function canFullscreen(): boolean {
  return typeof document !== 'undefined' && document.fullscreenEnabled
}

function subscribeNothing() {
  return () => undefined
}

/** Full screen for `target` (the browser's Escape leaves it); focus goes back to the button. */
function useFullscreen(target: React.RefObject<HTMLElement | null>): Fullscreen {
  const supported = React.useSyncExternalStore(subscribeNothing, canFullscreen, () => false)
  const [active, setActive] = React.useState(false)
  React.useEffect(() => {
    let was = false
    const onChange = () => {
      const el = target.current
      const now = el !== null && document.fullscreenElement === el
      if (was && !now) el?.querySelector<HTMLElement>('[data-code-graph-fullscreen]')?.focus()
      was = now
      setActive(now)
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
    }
  }, [target])
  const toggle = () => {
    if (active) void document.exitFullscreen()
    else void target.current?.requestFullscreen()
  }
  return { supported, active, toggle }
}

interface KindOption {
  kind: string
  label: string
}

function CodeGraphToolbar({
  view,
  onViewChange,
  onSearch,
  kinds,
  hiddenKinds,
  onHiddenKindsChange,
  statusLayer,
  onStatusLayerChange,
  hasStatuses,
  fullscreen,
}: {
  view: CodeGraphView
  onViewChange: (view: CodeGraphView) => void
  onSearch: () => void
  kinds: readonly KindOption[]
  hiddenKinds: ReadonlySet<string>
  onHiddenKindsChange: (hidden: string[]) => void
  statusLayer: boolean
  onStatusLayerChange: (on: boolean) => void
  hasStatuses: boolean
  fullscreen: Fullscreen
}) {
  const t = useCoreloomI18n().messages.codeGraph
  const hidden = kinds.filter((k) => hiddenKinds.has(k.kind)).length
  const fullscreenLabel = fullscreen.active ? t.exitFullscreen : t.fullscreen
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-border-subtle px-3 py-2">
      <ToggleGroup
        type="single"
        size="sm"
        variant="outline"
        value={view}
        aria-label={t.view}
        onValueChange={(v) => {
          if (v === 'graph' || v === 'list') onViewChange(v)
        }}
      >
        <ToggleGroupItem value="graph">
          <NetworkIcon aria-hidden />
          {t.graph}
        </ToggleGroupItem>
        <ToggleGroupItem value="list">
          <ListIcon aria-hidden />
          {t.list}
        </ToggleGroupItem>
      </ToggleGroup>
      <Button variant="outline" size="sm" onClick={onSearch} aria-keyshortcuts="Control+K Meta+K">
        <SearchIcon aria-hidden />
        {t.search}
        <Kbd aria-hidden className="max-sm:hidden">
          ⌘K
        </Kbd>
      </Button>
      {kinds.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              <FilterIcon aria-hidden />
              {hidden ? t.hiddenKinds(hidden) : t.kindsMenu}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>{t.kindsLabel}</DropdownMenuLabel>
            {kinds.map((k) => (
              <DropdownMenuCheckboxItem
                key={k.kind}
                checked={!hiddenKinds.has(k.kind)}
                onSelect={(event) => {
                  event.preventDefault()
                }}
                onCheckedChange={(checked) => {
                  const next = new Set(hiddenKinds)
                  if (checked) next.delete(k.kind)
                  else next.add(k.kind)
                  onHiddenKindsChange([...next].sort())
                }}
              >
                {k.label}
              </DropdownMenuCheckboxItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={hidden === 0}
              onSelect={() => {
                onHiddenKindsChange([])
              }}
            >
              {t.showAll}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {hasStatuses ? (
        <Toggle
          size="sm"
          variant="outline"
          pressed={statusLayer}
          onPressedChange={onStatusLayerChange}
        >
          <PaletteIcon aria-hidden />
          {t.statusLayer}
        </Toggle>
      ) : null}
      {fullscreen.supported ? (
        <Button
          variant="ghost"
          size="icon-sm"
          className="ml-auto"
          aria-label={fullscreenLabel}
          aria-pressed={fullscreen.active}
          title={fullscreenLabel}
          data-code-graph-fullscreen=""
          onClick={fullscreen.toggle}
        >
          {fullscreen.active ? <ShrinkIcon aria-hidden /> : <FullscreenIcon aria-hidden />}
        </Button>
      ) : null}
    </div>
  )
}

/** Zoom in, zoom out and fit, on the canvas. */
function CanvasButtons() {
  const t = useCoreloomI18n().messages.codeGraph
  const flow = useReactFlow()
  const buttons = [
    { label: t.zoomIn, icon: ZoomInIcon, run: () => void flow.zoomIn() },
    { label: t.zoomOut, icon: ZoomOutIcon, run: () => void flow.zoomOut() },
    {
      label: t.fit,
      icon: MaximizeIcon,
      run: () => void flow.fitView({ padding: 0.12, maxZoom: 1 }),
    },
  ]
  return (
    <Panel position="top-right" className="!m-2 flex gap-1">
      {buttons.map(({ label, icon: Icon, run }) => (
        <Button
          key={label}
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={label}
          title={label}
          onClick={run}
          className="bg-background"
        >
          <Icon aria-hidden />
        </Button>
      ))}
    </Panel>
  )
}

/** The statuses in use, with how many nodes have each: the key to the status colours. */
function StatusLegend({
  statuses,
  counts,
}: {
  statuses: CodeGraphStatuses
  counts: ReadonlyMap<string, number>
}) {
  const t = useCoreloomI18n().messages.codeGraph
  const { formatNumber } = useCoreloomI18n()
  const used = Object.entries(statuses).flatMap(([key, status]) =>
    status && (counts.get(key) ?? 0) > 0 ? [{ key, status }] : [],
  )
  if (!used.length) return null
  return (
    <ul
      aria-label={t.legend}
      className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 border-t border-border-subtle px-3 py-2 text-[12px]"
    >
      {used.map(({ key, status }) => (
        <li key={key} className="flex items-center gap-1.5">
          <span aria-hidden className={cn('size-3 rounded-sm border', TONE_NODE[status.tone])} />
          <span className={TONE_TEXT[status.tone]}>{status.label}</span>
          <span className="text-muted-foreground tabular-nums">
            {formatNumber(counts.get(key) ?? 0)}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** The selected node: what it is, and what can be done with it. */
function SelectionBar({
  node,
  kindLabel,
  status,
  group,
  expanded,
  focused,
  onOpen,
  onFocus,
  onToggle,
  onClear,
}: {
  node: CodeGraphNode
  kindLabel: string
  status: { label: string; tone: CodeGraphTone } | undefined
  group: boolean
  expanded: boolean
  focused: boolean
  onOpen: ((key: string) => void) | undefined
  onFocus: (key: string) => void
  onToggle: (key: string) => void
  onClear: () => void
}) {
  const t = useCoreloomI18n().messages.codeGraph
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border-subtle px-3 py-2">
      <div className="flex min-w-0 flex-1 basis-56 flex-col">
        <p className="m-0 truncate text-[13px] font-semibold text-foreground">
          {node.label}
          <span className="font-normal text-fg-secondary">{` · ${kindLabel}`}</span>
          {status ? (
            <span
              className={cn('font-medium', TONE_TEXT[status.tone])}
            >{` · ${status.label}`}</span>
          ) : null}
        </p>
        {node.description ? (
          <p className="m-0 truncate text-[12.5px] text-fg-secondary">{node.description}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {onOpen ? (
          <Button
            size="sm"
            onClick={() => {
              onOpen(node.key)
            }}
          >
            {t.open}
          </Button>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          aria-pressed={focused}
          onClick={() => {
            onFocus(node.key)
          }}
        >
          {focused ? t.unfocus : t.focus}
        </Button>
        {group ? (
          <Button
            variant="outline"
            size="sm"
            aria-expanded={expanded}
            onClick={() => {
              onToggle(node.key)
            }}
          >
            {expanded ? t.collapse(node.label) : t.expand(node.label)}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t.clear}
          title={t.clear}
          onClick={onClear}
        >
          <XIcon aria-hidden />
        </Button>
      </div>
    </div>
  )
}

export {
  CanvasButtons,
  CodeGraphToolbar,
  type CodeGraphView,
  type Fullscreen,
  type KindOption,
  SelectionBar,
  StatusLegend,
  useFullscreen,
}
