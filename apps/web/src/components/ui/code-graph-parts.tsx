import {
  BaseEdge,
  type Edge as FlowEdge,
  EdgeLabelRenderer,
  type EdgeProps,
  getBezierPath,
  Handle,
  type Node,
  type NodeProps,
  Position,
} from '@xyflow/react'
import {
  AppWindowIcon,
  BoxesIcon,
  BoxIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleDotIcon,
  Columns3Icon,
  DatabaseIcon,
  FileCodeIcon,
  GlobeIcon,
  type LucideIcon,
  RouteIcon,
  SquareFunctionIcon,
  TableIcon,
  TimerIcon,
} from 'lucide-react'
import * as React from 'react'

import type { VisibleNode } from '@/components/ui/code-graph-model'
import { useCoreloomI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** How a kind is drawn: its name (else the locale's, for the default kinds), icon and shape. */
interface CodeGraphKind {
  label?: string
  icon?: LucideIcon
  /** `box` (default), `pill` (things outside the system), `frame` (an app or a module). */
  shape?: 'box' | 'pill' | 'frame'
}

type CodeGraphKinds = Readonly<Partial<Record<string, CodeGraphKind>>>

type CodeGraphTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

/** A status of the status layer (a requirement verdict, a test result): its name and tone. */
interface CodeGraphStatus {
  label: string
  tone: CodeGraphTone
}

type CodeGraphStatuses = Readonly<Partial<Record<string, CodeGraphStatus>>>

/** Routes, jobs, modules, entities, tables, columns, outside services, apps, stores, files, functions. */
const DEFAULT_CODE_GRAPH_KINDS = {
  app: { icon: AppWindowIcon, shape: 'frame' },
  domain: { icon: BoxesIcon, shape: 'frame' },
  module: { icon: BoxesIcon, shape: 'frame' },
  route: { icon: RouteIcon },
  job: { icon: TimerIcon },
  entity: { icon: BoxIcon },
  model: { icon: BoxIcon },
  table: { icon: TableIcon },
  column: { icon: Columns3Icon },
  store: { icon: DatabaseIcon, shape: 'pill' },
  external: { icon: GlobeIcon, shape: 'pill' },
  file: { icon: FileCodeIcon },
  function: { icon: SquareFunctionIcon },
} satisfies CodeGraphKinds

/** Worse first: a group takes the worst tone of what it holds. */
const TONE_ORDER: readonly CodeGraphTone[] = ['danger', 'warning', 'info', 'success', 'neutral']

const TONE_NODE: Record<CodeGraphTone, string> = {
  neutral: 'border-border bg-card',
  info: 'border-info/60 bg-info-subtle',
  success: 'border-success/60 bg-success-subtle',
  warning: 'border-warning/70 bg-warning-subtle',
  danger: 'border-destructive/70 bg-destructive-subtle',
}

const TONE_TEXT: Record<CodeGraphTone, string> = {
  neutral: 'text-muted-foreground',
  info: 'text-info',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-destructive',
}

/** How a node looks: computed by CodeGraph for each drawn node. */
interface CodeGraphNodeLook {
  kindLabel: string
  icon: LucideIcon
  shape: 'box' | 'pill' | 'frame'
  status?: CodeGraphStatus
  /** The worst status inside a collapsed group (the whole-graph colouring). */
  tone?: CodeGraphTone
  /** The accessible name: label, kind, status, what it holds, its links. */
  name: string
  selected: boolean
  dimmed: boolean
  onPath: boolean
}

/** What a node needs to draw itself; the handlers come from the context. */
interface CodeGraphNodeData extends CodeGraphNodeLook {
  visible: VisibleNode
  tabStop: boolean
}

/**
 * What React Flow holds for each node: only what is cheap to compute for thousands of them. The
 * rest of the look (the accessible name above all) is computed when a node is drawn, and on a
 * large graph only the nodes in view are.
 */
interface CodeGraphFlowData extends Record<string, unknown> {
  visible: VisibleNode
  tabStop: boolean
  /** The node's colour in the minimap. */
  mapTone: CodeGraphTone
}

interface CodeGraphEdgeData extends Record<string, unknown> {
  count: number
  kinds: readonly string[]
  dimmed: boolean
  onPath: boolean
  highlighted: boolean
}

type CodeGraphFlowNode = Node<CodeGraphFlowData, 'code' | 'group'>
type CodeGraphFlowEdge = FlowEdge<CodeGraphEdgeData, 'merged'>

interface CodeGraphActions {
  select: (key: string) => void
  open: (key: string) => void
  toggle: (key: string) => void
  onKeyDown: (event: React.KeyboardEvent, key: string) => void
  onFocus: (key: string) => void
  register: (key: string, element: HTMLButtonElement | null) => void
  /** How a node looks, computed when it is drawn. */
  look: (key: string) => CodeGraphNodeLook
}

const CodeGraphActionsContext = React.createContext<CodeGraphActions | null>(null)

function useActions(): CodeGraphActions {
  const actions = React.use(CodeGraphActionsContext)
  if (!actions) throw new Error('CodeGraph parts must sit inside a CodeGraph.')
  return actions
}

/** A drawn node's whole look: React Flow's data and the look from the context. */
function useNodeData(flow: CodeGraphFlowData): CodeGraphNodeData {
  const { look } = useActions()
  return { ...look(flow.visible.key), visible: flow.visible, tabStop: flow.tabStop }
}

/** The worst tone among `tones`, or undefined when there are none. */
function worstTone(tones: Iterable<CodeGraphTone>): CodeGraphTone | undefined {
  const set = new Set(tones)
  return TONE_ORDER.find((tone) => set.has(tone))
}

const HANDLE = '!size-1 !min-h-0 !min-w-0 !border-0 !bg-transparent'

function Handles() {
  return (
    <>
      <Handle type="target" position={Position.Left} isConnectable={false} className={HANDLE} />
      <Handle type="source" position={Position.Right} isConnectable={false} className={HANDLE} />
    </>
  )
}

/** The node's button: one tab stop for the whole canvas, arrows move between nodes. */
function NodeButton({
  data,
  className,
  children,
}: {
  data: CodeGraphNodeData
  className?: string
  children: React.ReactNode
}) {
  const actions = useActions()
  const key = data.visible.key
  return (
    <button
      ref={(element) => {
        actions.register(key, element)
      }}
      type="button"
      data-code-graph-node={key}
      tabIndex={data.tabStop ? 0 : -1}
      aria-pressed={data.selected}
      aria-label={data.name}
      onClick={() => {
        actions.select(key)
      }}
      onDoubleClick={() => {
        actions.open(key)
      }}
      onFocus={() => {
        actions.onFocus(key)
      }}
      onKeyDown={(event) => {
        actions.onKeyDown(event, key)
      }}
      className={cn(
        'nodrag nopan cursor-pointer outline-none focus-visible:ring-[3px] focus-visible:ring-ring',
        className,
      )}
    >
      {children}
    </button>
  )
}

function leafClass(data: CodeGraphNodeData): string {
  const tone = data.dimmed ? 'neutral' : (data.status?.tone ?? data.tone ?? 'neutral')
  // Faded without opacity on the text: a faded node must stay readable (and pass contrast).
  return cn(
    'flex h-full w-full items-center gap-2.5 border px-3 text-left transition-[border-color,box-shadow,background-color] duration-base hover:border-border-strong',
    data.shape === 'pill' ? 'rounded-full' : 'rounded-lg',
    data.visible.group && 'border-dashed',
    TONE_NODE[tone],
    data.dimmed ? 'border-border-subtle bg-inset shadow-none' : 'shadow-xs',
    data.selected && 'border-primary ring-2 ring-primary/40',
    data.onPath && !data.selected && 'border-primary',
  )
}

/** The node's name, then its kind (or what a closed group holds) and its status. */
function LeafText({ data }: { data: CodeGraphNodeData }) {
  const t = useCoreloomI18n().messages.codeGraph
  const { visible, status } = data
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span
        className={cn(
          'truncate text-[13px] leading-5 font-semibold',
          data.dimmed ? 'text-muted-foreground' : 'text-foreground',
        )}
      >
        {visible.node.label}
      </span>
      <span aria-hidden className="flex min-w-0 items-center gap-1.5 text-[11.5px] leading-4">
        <span className="truncate text-fg-secondary">
          {visible.group && !visible.expanded ? t.holds(visible.hidden) : data.kindLabel}
        </span>
        {status ? (
          <span className={cn('shrink-0 truncate font-medium', TONE_TEXT[status.tone])}>
            · {status.label}
          </span>
        ) : null}
      </span>
    </span>
  )
}

function CodeGraphLeaf({ data: flow }: NodeProps<CodeGraphFlowNode>) {
  const data = useNodeData(flow)
  const { visible, icon: Icon } = data
  // An opaque base under the tinted surface: links pass behind nodes, never through them.
  return (
    <div
      className={cn('h-full w-full bg-card', data.shape === 'pill' ? 'rounded-full' : 'rounded-lg')}
    >
      <Handles />
      <NodeButton data={data} className={leafClass(data)}>
        <span
          aria-hidden
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-md',
            data.dimmed ? 'text-muted-foreground' : 'bg-secondary text-fg-secondary',
          )}
        >
          <Icon className="size-4" />
        </span>
        <LeafText data={data} />
        {visible.node.badge ? (
          <span
            aria-hidden
            className="max-w-20 shrink-0 truncate rounded-full border border-border bg-background px-1.5 font-mono text-[10.5px] leading-4 text-fg-secondary"
          >
            {visible.node.badge}
          </span>
        ) : null}
      </NodeButton>
    </div>
  )
}

function CodeGraphGroup({ data: flow }: NodeProps<CodeGraphFlowNode>) {
  const data = useNodeData(flow)
  const t = useCoreloomI18n().messages.codeGraph
  const actions = useActions()
  const { visible, icon: Icon, status } = data
  return (
    <div
      className={cn(
        'relative h-full w-full rounded-xl border transition-colors duration-fast',
        data.selected ? 'border-primary' : 'border-border',
        data.dimmed ? 'border-border-subtle bg-transparent' : 'bg-card/60',
      )}
    >
      <Handles />
      <div className="absolute inset-x-2 top-2 flex items-center gap-1">
        <button
          type="button"
          tabIndex={-1}
          aria-label={t.collapse(visible.node.label)}
          onClick={() => {
            actions.toggle(visible.key)
          }}
          className="nodrag nopan flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          <ChevronDownIcon aria-hidden className="size-4" />
        </button>
        <NodeButton
          data={data}
          className="flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-left hover:bg-accent/60"
        >
          <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-mono text-[11px] font-semibold tracking-[0.08em] text-fg-secondary uppercase">
            {visible.node.label}
          </span>
          {status ? (
            <span
              aria-hidden
              className={cn('shrink-0 text-[11.5px] font-medium', TONE_TEXT[status.tone])}
            >
              · {status.label}
            </span>
          ) : null}
        </NodeButton>
      </div>
    </div>
  )
}

/** Stroke width for a link that merges `count` links: 1.5 for one, up to 6. */
function strokeFor(count: number): number {
  return Math.min(6, 1.5 + Math.log2(Math.max(1, count)))
}

/** A link on the lit path is in the accent; one touching the selected node stands out. */
function edgeTone(data: CodeGraphEdgeData | undefined): string {
  if (data?.onPath) return 'stroke-primary'
  return data?.highlighted ? 'stroke-foreground' : 'stroke-border-strong'
}

function CodeGraphMergedEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  markerEnd,
}: EdgeProps<CodeGraphFlowEdge>) {
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  })
  const count = data?.count ?? 1
  const tone = edgeTone(data)
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        className={cn(tone, 'transition-opacity duration-fast', data?.dimmed && 'opacity-20')}
        style={{ strokeWidth: data?.onPath ? strokeFor(count) + 1 : strokeFor(count) }}
      />
      {count > 1 && !data?.dimmed ? (
        <EdgeLabelRenderer>
          <span
            aria-hidden
            className="nodrag nopan pointer-events-none absolute rounded-full border border-border bg-background px-1.5 font-mono text-[10.5px] leading-4 text-fg-secondary tabular-nums"
            style={{
              transform: `translate(-50%, -50%) translate(${String(labelX)}px, ${String(labelY)}px)`,
            }}
          >
            {count}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  )
}

const NODE_TYPES = { code: CodeGraphLeaf, group: CodeGraphGroup }
const EDGE_TYPES = { merged: CodeGraphMergedEdge }

/** The collapse toggle's icon for a list (closed: chevron right). */
function ExpandIcon({ open, className }: { open: boolean; className?: string }) {
  const Icon = open ? ChevronDownIcon : ChevronRightIcon
  return <Icon aria-hidden className={className} />
}

export {
  type CodeGraphActions,
  CodeGraphActionsContext,
  type CodeGraphEdgeData,
  type CodeGraphFlowData,
  type CodeGraphFlowEdge,
  type CodeGraphFlowNode,
  type CodeGraphKind,
  type CodeGraphKinds,
  type CodeGraphNodeData,
  type CodeGraphNodeLook,
  type CodeGraphStatus,
  type CodeGraphStatuses,
  type CodeGraphTone,
  DEFAULT_CODE_GRAPH_KINDS,
  CircleDotIcon as DefaultKindIcon,
  EDGE_TYPES,
  ExpandIcon,
  NODE_TYPES,
  strokeFor,
  TONE_NODE,
  TONE_TEXT,
  worstTone,
}
