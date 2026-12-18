'use client'

// Coreloom UI — CodeGraph. An architecture graph made from code: apps, stores and outside services;
// the business modules inside an app and their links; the routes, jobs, entities and tables inside
// a module. Groups nest and collapse (their links merge, thicker by count), a node's links can be
// shown alone, the path between two nodes lights up, a status layer colours nodes from data, and a
// list view says it all in text. Laid out by ELK in a Web Worker and kept stable between versions
// through `previousPositions`. Data in, events out: it fetches nothing.
import { ReactFlowProvider } from '@xyflow/react'
import * as React from 'react'

import { CodeGraphCanvas } from '@/components/ui/code-graph-canvas'
import {
  CodeGraphToolbar,
  type CodeGraphView,
  SelectionBar,
  StatusLegend,
  useFullscreen,
} from '@/components/ui/code-graph-controls'
import { useCodeGraphLayout } from '@/components/ui/code-graph-engine'
import {
  useDim,
  useKindResolver,
  useNodeLook,
  usePath,
  worstTones,
} from '@/components/ui/code-graph-hooks'
import type { CodeGraphPoint, CodeGraphPositions } from '@/components/ui/code-graph-layout'
import { CodeGraphList, CodeGraphSearch } from '@/components/ui/code-graph-list'
import {
  ancestorsOf,
  type CodeGraphEdge,
  type CodeGraphFilters,
  type CodeGraphNode,
  indexGraph,
  neighboursOf,
  visibleGraph,
} from '@/components/ui/code-graph-model'
import {
  type CodeGraphKind,
  type CodeGraphKinds,
  type CodeGraphStatus,
  type CodeGraphStatuses,
  type CodeGraphTone,
  DEFAULT_CODE_GRAPH_KINDS,
} from '@/components/ui/code-graph-parts'
import { Spinner } from '@/components/ui/spinner'
import { useCoreloomI18n } from '@/lib/i18n'
import { useControllableState } from '@/lib/use-controllable-state'
import { cn } from '@/lib/utils'

interface CodeGraphProps {
  nodes: readonly CodeGraphNode[]
  edges: readonly CodeGraphEdge[]
  /** How each kind is drawn; merged over the default kinds. */
  kinds?: CodeGraphKinds
  /** The status layer: a name and a tone per status key used by `nodes`. */
  statuses?: CodeGraphStatuses
  /** Positions from an earlier `onLayout`, by key: nodes that were there stay where they were. */
  previousPositions?: CodeGraphPositions
  /** Controlled selection (`null`: none). */
  selected?: string | null
  defaultSelected?: string | null
  onSelect?: (key: string | null) => void
  /** Controlled focus: only this node's links stand out (`null`: everything). */
  focus?: string | null
  defaultFocus?: string | null
  onFocusChange?: (key: string | null) => void
  /** Two keys: the shortest chain of links between them lights up. */
  path?: readonly [string, string] | null
  filters?: CodeGraphFilters
  defaultFilters?: CodeGraphFilters
  onFiltersChange?: (filters: CodeGraphFilters) => void
  /** Groups drawn open, by key (controlled). Closed groups merge what they hold. */
  expanded?: readonly string[]
  defaultExpanded?: readonly string[]
  onExpandedChange?: (expanded: string[]) => void
  view?: CodeGraphView
  /** Left out: the list on a box narrower than 480 px, else the graph. */
  defaultView?: CodeGraphView
  onViewChange?: (view: CodeGraphView) => void
  /** Enter, a double click or Open on a node: show its code in a side panel, say. */
  onOpen?: (key: string) => void
  /** Every new layout's positions, by key: keep them and pass them back as `previousPositions`. */
  onLayout?: (positions: CodeGraphPositions) => void
  /** The canvas's height in px (default 560); full screen fills the screen. */
  height?: number
  /** The overview in the corner of the canvas (default true; hidden on phones). */
  minimap?: boolean
  /** Names the graph for screen readers (default: "Code graph"). */
  label?: string
  className?: string
}

const NO_KEYS: readonly string[] = []
const NO_FILTERS: CodeGraphFilters = {}
/** Narrower than this (px), the list view comes first: the graph would be too small to read. */
const NARROW = 480

/** The box's width, to pick the first view. */
function useWidth(target: React.RefObject<HTMLElement | null>) {
  const [width, setWidth] = React.useState(0)
  React.useEffect(() => {
    const el = target.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setWidth(el.clientWidth)
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
    }
  }, [target])
  return width
}

/** Graph or list: the parent's, else the person's choice, else the list on a narrow box. */
function useView(props: CodeGraphProps, root: React.RefObject<HTMLElement | null>) {
  const [chosen, setChosen] = React.useState(props.defaultView)
  const width = useWidth(root)
  const narrow = width > 0 && width < NARROW
  const view: CodeGraphView = props.view ?? chosen ?? (narrow ? 'list' : 'graph')
  const setView = (next: CodeGraphView) => {
    setChosen(next)
    props.onViewChange?.(next)
  }
  return [view, setView] as const
}

/** ⌘K / Ctrl+K anywhere inside the graph opens the search (not page-wide: the app may use it). */
function useSearchShortcut(target: React.RefObject<HTMLElement | null>, open: () => void) {
  const run = React.useRef(open)
  React.useEffect(() => {
    run.current = open
  }, [open])
  React.useEffect(() => {
    const el = target.current
    if (!el) return
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        run.current()
      }
    }
    el.addEventListener('keydown', onKey)
    return () => {
      el.removeEventListener('keydown', onKey)
    }
  }, [target])
}

/** Selection, focus, filters, open groups: each owned by the parent or kept here. */
function useGraphState(props: CodeGraphProps) {
  const [selected, setSelected] = useControllableState({
    value: props.selected,
    defaultValue: props.defaultSelected ?? null,
    onChange: props.onSelect,
  })
  const [focus, setFocus] = useControllableState({
    value: props.focus,
    defaultValue: props.defaultFocus ?? null,
    onChange: props.onFocusChange,
  })
  const [filters, setFilters] = useControllableState({
    value: props.filters,
    defaultValue: props.defaultFilters ?? NO_FILTERS,
    onChange: props.onFiltersChange,
  })
  const { onExpandedChange } = props
  const [expandedList, setExpandedList] = useControllableState<readonly string[]>({
    value: props.expanded,
    defaultValue: props.defaultExpanded ?? NO_KEYS,
    onChange: onExpandedChange
      ? (next) => {
          onExpandedChange([...next])
        }
      : undefined,
  })
  const expanded = React.useMemo(() => new Set(expandedList), [expandedList])
  const setExpanded = (next: ReadonlySet<string>) => {
    if (next.size !== expanded.size || [...next].some((k) => !expanded.has(k)))
      setExpandedList([...next].sort())
  }
  return { selected, setSelected, focus, setFocus, filters, setFilters, expanded, setExpanded }
}

/** The graph as drawn for the current state: index, drawn nodes and links, layout, looks. */
function useDrawnGraph(
  props: CodeGraphProps,
  state: ReturnType<typeof useGraphState>,
  statusLayer: boolean,
) {
  const { nodes, edges, statuses } = props
  const { selected, focus, filters, expanded } = state
  const index = React.useMemo(() => indexGraph(nodes), [nodes])
  const hiddenKinds = React.useMemo(() => new Set(filters.hiddenKinds ?? []), [filters])
  const graph = React.useMemo(
    () => visibleGraph(index, edges, expanded, filters),
    [index, edges, expanded, filters],
  )
  const { layout, busy } = useCodeGraphLayout(graph, props.previousPositions, props.onLayout)
  const drawn = layout?.graph ?? graph
  const kindOf = useKindResolver(props.kinds)
  const labelOf = React.useCallback((key: string) => index.byKey.get(key)?.label ?? key, [index])
  const tones = React.useMemo(() => worstTones(index, statuses), [index, statuses])
  const lit = usePath(props.path, edges, drawn, labelOf)
  const shownFocus = focus === null ? undefined : drawn.shownAs.get(focus)
  const neighbours = React.useMemo(
    () => (shownFocus === undefined ? null : neighboursOf(drawn, shownFocus)),
    [drawn, shownFocus],
  )
  const shownSelected = selected === null ? null : (drawn.shownAs.get(selected) ?? null)
  const dim = useDim(neighbours, lit)
  const statusOf = React.useCallback(
    (key: string): CodeGraphStatus | undefined => {
      const status = index.byKey.get(key)?.status
      return statusLayer && status !== undefined ? statuses?.[status] : undefined
    },
    [index, statusLayer, statuses],
  )
  const look = useNodeLook({
    graph: drawn,
    index,
    kindOf,
    statusOf,
    statuses,
    tones: statusLayer ? tones : null,
    selected: shownSelected,
    dim,
    lit,
  })
  const statusCounts = React.useMemo(() => {
    const counts = new Map<string, number>()
    for (const node of index.byKey.values())
      if (node.status !== undefined) counts.set(node.status, (counts.get(node.status) ?? 0) + 1)
    return counts
  }, [index])
  const kindOptions = React.useMemo(
    () =>
      [...new Set([...index.byKey.values()].map((n) => n.kind))]
        .sort()
        .map((kind) => ({ kind, label: kindOf(kind).label })),
    [index, kindOf],
  )
  const order = React.useMemo(() => drawn.nodes.map((n) => n.key), [drawn])
  const closed = React.useMemo(
    () => new Set(drawn.nodes.filter((n) => n.group && !n.expanded).map((n) => n.key)),
    [drawn],
  )
  const mapTone = React.useCallback(
    (key: string): CodeGraphTone =>
      statusOf(key)?.tone ??
      (statusLayer && closed.has(key) ? tones.get(key) : undefined) ??
      'neutral',
    [statusOf, statusLayer, closed, tones],
  )
  return {
    index,
    hiddenKinds,
    layout,
    busy,
    drawn,
    kindOf,
    labelOf,
    lit,
    look,
    dim,
    shownSelected,
    statusOf,
    statusCounts,
    kindOptions,
    order,
    mapTone,
  }
}

/** What people do to the graph: select, focus, expand, search; with what to announce and show. */
function useGraphActions(
  state: ReturnType<typeof useGraphState>,
  g: ReturnType<typeof useDrawnGraph>,
) {
  const t = useCoreloomI18n().messages.codeGraph
  const [searching, setSearching] = React.useState(false)
  const [fitTo, setFitTo] = React.useState<readonly string[] | null>(null)
  const [announcement, setAnnouncement] = React.useState('')
  const [focusRequest, setFocusRequest] = React.useState<{ key: string; id: number } | null>(null)
  const requestFocus = (key: string) => {
    setFocusRequest((last) => ({ key, id: (last?.id ?? 0) + 1 }))
  }
  const { focus, expanded } = state
  const select = (key: string | null) => {
    state.setSelected(key)
    setAnnouncement(key === null ? '' : t.selected(g.labelOf(key)))
  }
  const toggleFocus = (key: string) => {
    const next = focus === key ? null : key
    state.setFocus(next)
    setAnnouncement(next === null ? '' : t.focused(g.labelOf(next)))
    const shown = next === null ? undefined : g.drawn.shownAs.get(next)
    setFitTo(shown === undefined ? null : [...neighboursOf(g.drawn, shown)])
  }
  const setOpen = (key: string, open: boolean) => {
    const next = new Set(expanded)
    if (open) next.add(key)
    else next.delete(key)
    state.setExpanded(next)
  }
  const pick = (key: string) => {
    setSearching(false)
    state.setExpanded(new Set([...expanded, ...ancestorsOf(g.index, key)]))
    select(key)
    setFitTo([key])
    requestFocus(key)
  }
  // From the keyboard: expanding or collapsing redraws the group, the focus stays on it.
  const expandFromKeys = (key: string, open: boolean) => {
    setOpen(key, open)
    requestFocus(key)
  }
  const escape = () => {
    if (focus !== null) toggleFocus(focus)
    else select(null)
  }
  return {
    searching,
    setSearching,
    fitTo,
    focusRequest,
    announcement,
    select,
    toggleFocus,
    setOpen,
    expandFromKeys,
    pick,
    escape,
  }
}

/** The canvas once laid out, a short wait before. */
function CanvasArea({
  g,
  a,
  props,
  height,
  expanded,
}: {
  g: ReturnType<typeof useDrawnGraph>
  a: ReturnType<typeof useGraphActions>
  props: CodeGraphProps
  height: number | string
  expanded: ReadonlySet<string>
}) {
  const t = useCoreloomI18n().messages.codeGraph
  if (!g.layout)
    return (
      <div
        className="flex items-center justify-center gap-2 text-[13px] text-muted-foreground"
        style={{ height }}
      >
        <Spinner aria-hidden />
        {t.laying}
      </div>
    )
  const { shownSelected } = g
  return (
    <ReactFlowProvider>
      <CodeGraphCanvas
        graph={g.layout.graph}
        boxes={g.layout.boxes}
        look={g.look}
        mapTone={g.mapTone}
        order={g.order}
        preferred={shownSelected ?? g.order[0]}
        path={g.lit.edges}
        dim={g.dim}
        selected={shownSelected}
        fitTo={a.fitTo}
        focusRequest={a.focusRequest}
        height={height}
        minimap={props.minimap ?? true}
        label={props.label ?? t.label}
        actions={{
          select: (key) => {
            a.select(shownSelected === key ? null : key)
          },
          open: (key) => props.onOpen?.(key),
          toggle: (key) => {
            a.setOpen(key, !expanded.has(key))
          },
        }}
        onEscape={a.escape}
        onExpand={a.expandFromKeys}
      />
    </ReactFlowProvider>
  )
}

/** The list, or the canvas (a short wait before its first layout), or the empty state. */
function GraphBody({
  view,
  g,
  a,
  props,
  state,
  statusLayer,
  height,
  canvasHeight,
}: {
  view: CodeGraphView
  g: ReturnType<typeof useDrawnGraph>
  a: ReturnType<typeof useGraphActions>
  props: CodeGraphProps
  state: ReturnType<typeof useGraphState>
  statusLayer: boolean
  height: number
  /** The canvas fills the screen in full screen ("100%"). */
  canvasHeight: number | string
}) {
  const t = useCoreloomI18n().messages.codeGraph
  const { selected } = state
  if (!g.index.byKey.size)
    return <p className="m-0 px-4 py-10 text-center text-[13px] text-muted-foreground">{t.empty}</p>
  if (view === 'graph')
    return <CanvasArea g={g} a={a} props={props} height={canvasHeight} expanded={state.expanded} />
  return (
    <CodeGraphList
      index={g.index}
      edges={props.edges}
      hiddenKinds={g.hiddenKinds}
      kindOf={g.kindOf}
      statuses={statusLayer ? props.statuses : undefined}
      selected={selected}
      onSelect={(key) => {
        a.select(selected === key ? null : key)
      }}
      onOpen={props.onOpen}
      maxHeight={height}
    />
  )
}

/** The panel of the selected node, when there is one. */
function SelectedBar({
  g,
  a,
  state,
  onOpen,
}: {
  g: ReturnType<typeof useDrawnGraph>
  a: ReturnType<typeof useGraphActions>
  state: ReturnType<typeof useGraphState>
  onOpen: ((key: string) => void) | undefined
}) {
  const { selected, expanded, focus } = state
  const node = selected === null ? undefined : g.index.byKey.get(selected)
  if (!node) return null
  return (
    <SelectionBar
      node={node}
      kindLabel={g.kindOf(node.kind).label}
      status={g.statusOf(node.key)}
      group={(g.index.children.get(node.key)?.length ?? 0) > 0}
      expanded={expanded.has(node.key)}
      focused={focus === node.key}
      onOpen={onOpen}
      onFocus={a.toggleFocus}
      onToggle={(key) => {
        a.setOpen(key, !expanded.has(key))
      }}
      onClear={() => {
        a.select(null)
      }}
    />
  )
}

function CodeGraph(props: CodeGraphProps) {
  const { statuses, height = 560, className } = props
  const state = useGraphState(props)
  const [statusLayer, setStatusLayer] = React.useState(true)
  const root = React.useRef<HTMLDivElement>(null)
  const fullscreen = useFullscreen(root)
  const [view, setView] = useView(props, root)
  const g = useDrawnGraph(props, state, statusLayer)
  const a = useGraphActions(state, g)
  useSearchShortcut(root, () => {
    a.setSearching(true)
  })
  const { lit } = g
  const busy = g.busy && g.index.byKey.size > 0 && view === 'graph'

  return (
    <div
      ref={root}
      data-slot="code-graph"
      aria-busy={busy || undefined}
      className={cn(
        'flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card',
        fullscreen.active && 'h-full rounded-none',
        className,
      )}
    >
      <CodeGraphToolbar
        view={view}
        onViewChange={setView}
        onSearch={() => {
          a.setSearching(true)
        }}
        kinds={g.kindOptions}
        hiddenKinds={g.hiddenKinds}
        onHiddenKindsChange={(hidden) => {
          state.setFilters({ ...state.filters, hiddenKinds: hidden })
        }}
        statusLayer={statusLayer}
        onStatusLayerChange={setStatusLayer}
        hasStatuses={g.statusCounts.size > 0 && statuses !== undefined}
        fullscreen={fullscreen}
      />
      <p aria-live="polite" className="sr-only">
        {[a.announcement, lit.text].filter(Boolean).join(' ')}
      </p>
      {lit.text ? (
        <p className="m-0 border-b border-border-subtle px-3 py-1.5 text-[12.5px] text-fg-secondary">
          {lit.text}
        </p>
      ) : null}
      <div className={cn('min-h-0', fullscreen.active && 'flex-1')}>
        <GraphBody
          view={view}
          g={g}
          a={a}
          props={props}
          state={state}
          statusLayer={statusLayer}
          height={height}
          canvasHeight={fullscreen.active ? '100%' : height}
        />
      </div>
      <SelectedBar g={g} a={a} state={state} onOpen={props.onOpen} />
      {statuses && statusLayer ? (
        <StatusLegend statuses={statuses} counts={g.statusCounts} />
      ) : null}
      <CodeGraphSearch
        open={a.searching}
        onOpenChange={a.setSearching}
        index={g.index}
        hiddenKinds={g.hiddenKinds}
        kindOf={g.kindOf}
        onPick={a.pick}
      />
    </div>
  )
}

export {
  CodeGraph,
  type CodeGraphEdge,
  type CodeGraphFilters,
  type CodeGraphKind,
  type CodeGraphKinds,
  type CodeGraphNode,
  type CodeGraphPoint,
  type CodeGraphPositions,
  type CodeGraphProps,
  type CodeGraphStatus,
  type CodeGraphStatuses,
  type CodeGraphTone,
  type CodeGraphView,
  DEFAULT_CODE_GRAPH_KINDS,
}
