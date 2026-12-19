import '@xyflow/react/dist/base.css'

import { MarkerType, MiniMap, type MiniMapNodeProps, ReactFlow, useReactFlow } from '@xyflow/react'
import * as React from 'react'

import { CanvasButtons } from '@/components/ui/code-graph-controls'
import { type Box, nextInDirection } from '@/components/ui/code-graph-layout'
import type { VisibleGraph } from '@/components/ui/code-graph-model'
import {
  type CodeGraphActions,
  CodeGraphActionsContext,
  type CodeGraphFlowEdge,
  type CodeGraphFlowNode,
  type CodeGraphNodeLook,
  type CodeGraphTone,
  EDGE_TYPES,
  NODE_TYPES,
} from '@/components/ui/code-graph-parts'
import { useCoreloomI18n } from '@/lib/i18n'

/** What each drawn node looks like, computed by CodeGraph. */
type NodeLook = CodeGraphNodeLook

const TONE_COLOUR: Record<CodeGraphTone, string> = {
  neutral: 'var(--color-border-strong)',
  info: 'var(--color-info)',
  success: 'var(--color-success)',
  warning: 'var(--color-warning)',
  danger: 'var(--color-destructive)',
}

/** Painting order (zIndexMode manual): group frames, then links, then the nodes on top. */
const EDGE_Z = 50
const LEAF_Z = 100

/** On a large graph, the keys the minimap draws (its groups and top-level nodes); null: all. */
const MinimapKeysContext = React.createContext<ReadonlySet<string> | null>(null)

/**
 * One node in the minimap. On a large graph only groups and top-level nodes are drawn: thousands
 * of leaves would cost as much to render (and to check) as the canvas, for dots too small to see.
 */
function MinimapNode({
  id,
  x,
  y,
  width,
  height,
  borderRadius,
  color,
  strokeColor,
}: MiniMapNodeProps) {
  const keys = React.use(MinimapKeysContext)
  if (keys && !keys.has(id)) return null
  return (
    <rect
      x={x}
      y={y}
      width={width}
      height={height}
      rx={borderRadius}
      ry={borderRadius}
      fill={color}
      stroke={strokeColor}
      strokeWidth={2}
    />
  )
}

/**
 * Above this many drawn nodes, only those in view are rendered, and the first view stops zooming
 * out at LARGE_FIT_ZOOM, where labels can still be read (the minimap shows the whole graph): a
 * page with thousands of node buttons gets slow to render, to scroll and for screen readers.
 */
const MANY_NODES = 400
const LARGE_FIT_ZOOM = 0.75

function flowNodes(
  graph: VisibleGraph,
  boxes: ReadonlyMap<string, Box>,
  mapTone: (key: string) => CodeGraphTone,
  tabStop: string | undefined,
): CodeGraphFlowNode[] {
  const out: CodeGraphFlowNode[] = []
  for (const visible of graph.nodes) {
    const box = boxes.get(visible.key)
    if (!box) continue
    const parent = visible.parent === undefined ? undefined : boxes.get(visible.parent)
    out.push({
      id: visible.key,
      type: visible.expanded ? 'group' : 'code',
      position: parent ? { x: box.x - parent.x, y: box.y - parent.y } : { x: box.x, y: box.y },
      ...(visible.parent !== undefined && parent ? { parentId: visible.parent } : {}),
      width: box.width,
      height: box.height,
      style: { width: box.width, height: box.height },
      data: { visible, tabStop: visible.key === tabStop, mapTone: mapTone(visible.key) },
      draggable: false,
      selectable: false,
      focusable: false,
      zIndex: visible.expanded ? visible.depth : LEAF_Z + visible.depth,
    })
  }
  return out
}

function flowEdges(
  graph: VisibleGraph,
  state: { dim: (key: string) => boolean; path: ReadonlySet<string>; selected: string | null },
): CodeGraphFlowEdge[] {
  return graph.edges.map((e) => {
    const onPath = state.path.has(e.id)
    const highlighted =
      state.selected !== null && (e.from === state.selected || e.to === state.selected)
    return {
      id: e.id,
      source: e.from,
      target: e.to,
      type: 'merged',
      focusable: false,
      selectable: false,
      zIndex: EDGE_Z,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 12,
        height: 12,
        // In pixels, not in stroke widths: a thick merged link keeps a small arrowhead.
        markerUnits: 'userSpaceOnUse',
        color: onPath ? 'var(--color-primary)' : 'var(--color-border-strong)',
      },
      data: {
        count: e.count,
        kinds: e.kinds,
        onPath,
        highlighted,
        dimmed: state.dim(e.from) && state.dim(e.to),
      },
    }
  })
}

/**
 * Where a key moves the focus from `key`: the node that way for an arrow, the first or last for
 * Home and End (undefined when there is none that way); null for keys that don't move it.
 */
function moveTarget(
  pressed: string,
  key: string,
  boxes: ReadonlyMap<string, Box>,
  order: readonly string[],
): string | undefined | null {
  switch (pressed) {
    case 'ArrowUp':
    case 'ArrowDown':
    case 'ArrowLeft':
    case 'ArrowRight':
      return nextInDirection(boxes, key, pressed)
    case 'Home':
      return order[0]
    case 'End':
      return order.at(-1)
    default:
      return null
  }
}

/**
 * The node buttons, the one that holds the focus, and a way to move it (the view follows). On a
 * large graph only the nodes in view are drawn, so a node out of view gets the focus once the view
 * has moved to it and its button exists.
 */
function useNodeFocus(
  canvas: React.RefObject<HTMLDivElement | null>,
  boxes: ReadonlyMap<string, Box>,
  tabStop: string | undefined,
) {
  const flow = useReactFlow()
  const buttons = React.useRef(new Map<string, HTMLButtonElement>())
  const pending = React.useRef<string | null>(null)
  const stop = React.useRef(tabStop)
  // Whether the tab stop's button exists; a boolean, so re-checking it doesn't re-render.
  const [stopDrawn, setStopDrawn] = React.useState(true)
  const sync = React.useCallback(() => {
    queueMicrotask(() => {
      setStopDrawn(stop.current === undefined || buttons.current.has(stop.current))
    })
  }, [])
  React.useEffect(() => {
    stop.current = tabStop
    sync()
  }, [tabStop, sync])
  const focusNode = (key: string) => {
    const button = buttons.current.get(key)
    const box = boxes.get(key)
    const area = canvas.current?.getBoundingClientRect()
    const r = button?.getBoundingClientRect()
    const inSight =
      area !== undefined &&
      r !== undefined &&
      r.left >= area.left &&
      r.right <= area.right &&
      r.top >= area.top &&
      r.bottom <= area.bottom
    // The view moves only when the node is out of sight.
    if (box && !inSight)
      void flow.setCenter(box.x + box.width / 2, box.y + box.height / 2, {
        zoom: Math.max(flow.getZoom(), 0.6),
        duration: 0,
      })
    if (button) button.focus({ preventScroll: true })
    else pending.current = key
  }
  const register = React.useCallback(
    (key: string, element: HTMLButtonElement | null) => {
      if (element) buttons.current.set(key, element)
      else buttons.current.delete(key)
      if (key === stop.current) sync()
      if (element && pending.current === key) {
        pending.current = null
        element.focus({ preventScroll: true })
      }
    },
    [sync],
  )
  return { focusNode, register, stopDrawn }
}

/**
 * The view and the focus following the graph: `fitTo` (a focus, a search pick) is brought into
 * view once laid out (a pick may first open the groups around it), without animation under reduced
 * motion; `focusRequest` (a search pick, a group opened or closed from the keyboard, which redraws
 * the node) moves the focus to its node.
 */
function useFollow(
  fitTo: readonly string[] | null,
  focusRequest: { key: string; id: number } | null,
  boxes: ReadonlyMap<string, Box>,
  focusNode: (key: string) => void,
) {
  const flow = useReactFlow()
  const fitted = React.useRef<readonly string[] | null>(null)
  React.useEffect(() => {
    if (!fitTo?.length || fitted.current === fitTo || !fitTo.every((id) => boxes.has(id))) return
    fitted.current = fitTo
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    void flow.fitView({
      nodes: fitTo.map((id) => ({ id })),
      padding: 0.25,
      maxZoom: 1,
      duration: reduce ? 0 : 300,
    })
  }, [fitTo, boxes, flow])

  const focusLatest = React.useRef(focusNode)
  React.useEffect(() => {
    focusLatest.current = focusNode
  })
  const focused = React.useRef(0)
  React.useEffect(() => {
    if (!focusRequest || focused.current === focusRequest.id || !boxes.has(focusRequest.key)) return
    // After the current task: a closing dialog hands the focus back first, then we move it.
    const timer = window.setTimeout(() => {
      focused.current = focusRequest.id
      focusLatest.current(focusRequest.key)
    }, 0)
    return () => {
      window.clearTimeout(timer)
    }
  }, [focusRequest, boxes])
}

function CodeGraphCanvas({
  graph,
  boxes,
  look,
  mapTone,
  order,
  preferred,
  path,
  dim,
  selected,
  fitTo,
  focusRequest,
  height,
  minimap,
  label,
  actions,
  onEscape,
  onExpand,
}: {
  graph: VisibleGraph
  boxes: ReadonlyMap<string, Box>
  look: (key: string) => NodeLook
  /** A node's colour in the minimap: cheap, it is asked for every node. */
  mapTone: (key: string) => CodeGraphTone
  /** Drawn keys in reading order. */
  order: readonly string[]
  /** The node that should hold the canvas's tab stop. */
  preferred: string | undefined
  path: ReadonlySet<string>
  dim: (key: string) => boolean
  selected: string | null
  /** Nodes to bring into view when they change (a focus, a search pick). */
  fitTo: readonly string[] | null
  /** A node to move the focus to once it is drawn (`id` changes for each request). */
  focusRequest: { key: string; id: number } | null
  height: number | string
  minimap: boolean
  label: string
  actions: Omit<CodeGraphActions, 'onKeyDown' | 'onFocus' | 'register' | 'look'>
  onEscape: () => void
  onExpand: (key: string, open: boolean) => void
}) {
  const t = useCoreloomI18n().messages.codeGraph
  const keysId = React.useId()
  const canvas = React.useRef<HTMLDivElement>(null)
  const [focusKey, setFocusKey] = React.useState<string | null>(null)
  const tabStop = focusKey !== null && boxes.has(focusKey) ? focusKey : preferred
  const { focusNode, register, stopDrawn } = useNodeFocus(canvas, boxes, tabStop)
  const large = graph.nodes.length > MANY_NODES
  const mapKeys = React.useMemo(
    () =>
      large
        ? new Set(graph.nodes.filter((n) => n.group || n.parent === undefined).map((n) => n.key))
        : null,
    [graph, large],
  )

  const nodes = React.useMemo(
    () => flowNodes(graph, boxes, mapTone, tabStop),
    [graph, boxes, mapTone, tabStop],
  )
  const edges = React.useMemo(
    () => flowEdges(graph, { dim, path, selected }),
    [graph, dim, path, selected],
  )

  // A focus or a search pick brings its nodes into view; a focus asked for by the graph lands.
  useFollow(fitTo, focusRequest, boxes, focusNode)

  // Without a drawn tab stop (it is out of view on a large graph), the canvas itself takes the
  // Tab and hands the focus to that node.

  const onCanvasFocus = (event: React.FocusEvent) => {
    if (event.target === event.currentTarget && tabStop !== undefined) focusNode(tabStop)
  }

  const onKeyDown = (event: React.KeyboardEvent, key: string) => {
    const target = moveTarget(event.key, key, boxes, order)
    if (target !== null) {
      event.preventDefault()
      if (target !== undefined) focusNode(target)
      return
    }
    const entry = graph.nodes.find((n) => n.key === key)
    if (event.key === 'Enter') {
      event.preventDefault()
      actions.open(key)
    } else if ((event.key === '+' || event.key === '=') && entry?.group) onExpand(key, true)
    else if (event.key === '-' && entry) onExpand(entry.group ? key : (entry.parent ?? key), false)
    else if (event.key === 'Escape') onEscape()
  }

  const context: CodeGraphActions = {
    ...actions,
    onKeyDown,
    onFocus: setFocusKey,
    register,
    look,
  }

  return (
    <CodeGraphActionsContext value={context}>
      <MinimapKeysContext value={mapKeys}>
        <div
          ref={canvas}
          role="group"
          aria-label={label}
          aria-describedby={keysId}
          tabIndex={stopDrawn ? undefined : 0}
          onFocus={onCanvasFocus}
          className="relative min-h-0 bg-inset/40 outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
          style={{ height }}
        >
          <p id={keysId} hidden>
            {t.keys}
          </p>
          <ReactFlow<CodeGraphFlowNode, CodeGraphFlowEdge>
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            onlyRenderVisibleElements={large}
            fitView
            fitViewOptions={{
              padding: 0.12,
              maxZoom: 1,
              minZoom: large ? LARGE_FIT_ZOOM : undefined,
            }}
            minZoom={0.02}
            zIndexMode="manual"
            maxZoom={2}
            proOptions={{ hideAttribution: true }}
            deleteKeyCode={null}
            ariaLabelConfig={{ 'minimap.ariaLabel': t.minimap }}
          >
            <CanvasButtons />
            {minimap ? (
              <MiniMap<CodeGraphFlowNode>
                className="!m-2 overflow-hidden rounded-md border border-border max-sm:hidden"
                style={{ width: 150, height: 100 }}
                bgColor="var(--color-card)"
                maskColor="color-mix(in oklab, var(--color-background) 72%, transparent)"
                nodeColor={(node) =>
                  node.data.visible.expanded ? 'transparent' : TONE_COLOUR[node.data.mapTone]
                }
                nodeStrokeColor={(node) =>
                  node.data.visible.expanded ? 'var(--color-border-strong)' : 'transparent'
                }
                pannable
                zoomable
                nodeComponent={MinimapNode}
              />
            ) : null}
          </ReactFlow>
        </div>
      </MinimapKeysContext>
    </CodeGraphActionsContext>
  )
}

export { CodeGraphCanvas, type NodeLook }
