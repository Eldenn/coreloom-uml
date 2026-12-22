// A project's Code tab while `code-graph` is on: the graph of its newest ready map, full height,
// from the system level down. An application opens in place (its modules are in the first answer)
// and a module's entities and processes are read when it is selected or opened, one level at a
// time. Open shows a node's side panel. The layout is kept per project in this browser.
import { BoxesIcon, CogIcon, LibraryIcon, PlusIcon, TerminalIcon, ZapIcon } from 'lucide-react'
import * as React from 'react'

import { CodeNodeSheet } from '@/code-graph/code-node-sheet'
import { CodeTextsPass } from '@/code-graph/code-texts-pass'
import {
  EvidenceSheet,
  NodeRequirements,
  PickBanner,
  PickConfirm,
  RequirementsAside,
} from '@/code-graph/spec-layer'
import { useFramedRequirement } from '@/code-graph/use-requirement-frame'
import { type SpecGraph, useSpecGraph, useSpecLayerEnabled } from '@/code-graph/use-spec-graph'
import { CodeMapSources } from '@/code-maps/code-map-sources'
import { FollowBadge } from '@/code-maps/code-tab'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  CodeGraph,
  type CodeGraphEdge,
  type CodeGraphFilters,
  type CodeGraphKinds,
  type CodeGraphProps,
  type CodeGraphView,
} from '@/components/ui/code-graph'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { TuyauError } from '@/lib/client'
import { useCodeGraph, useCodeGraphLevels, useCodeGraphTexts } from '@/lib/code-graph'
import { useKeptPositions } from '@/lib/code-graph-positions'
import {
  type CodeGraphOverview,
  type CodeTarget,
  drawnCodeGraph,
  opensALevel,
  textsByKey,
} from '@/lib/code-graph-view'
import { type CodeMapSummary, isReading, useCodeMaps } from '@/lib/code-maps'
import { useCoreloomI18n } from '@/lib/i18n'
import { useLocale, useT } from '@/lib/locale'

/** The graph is never shorter than this (px), whatever the window. */
const MIN_GRAPH_HEIGHT = 420
/** Room left under the graph (px). */
const BOTTOM_GAP = 24

export interface SpecUrlState {
  /** The requirement shown on the graph (`?requirement=<id>`). */
  requirement?: number | undefined
  /** "Link a node" mode for that requirement (`?pick=true`). */
  pick?: boolean | undefined
}

export function CodeGraphTab({
  projectId,
  spec = {},
  onSpecChange = () => undefined,
}: {
  projectId: number
  spec?: SpecUrlState
  onSpecChange?: (state: SpecUrlState) => void
}) {
  const t = useT().codeGraph
  const maps = useCodeMaps(projectId)
  const [adding, setAdding] = React.useState(false)
  if (maps.isPending) return <Skeleton className="h-96 w-full" />
  if (maps.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.loadFailed}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => void maps.refetch()}>
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  const newest = maps.data.at(0)
  const shown = maps.data.find((map) => map.status === 'ready')
  if (!newest)
    return (
      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle>{t.introTitle}</CardTitle>
            <CardDescription>{t.intro}</CardDescription>
          </CardHeader>
        </Card>
        <CodeMapSources projectId={projectId} />
      </div>
    )
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        {shown && <MapLine map={shown} />}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <FollowBadge projectId={projectId} />
          <Button
            variant="outline"
            onClick={() => {
              setAdding(true)
            }}
          >
            <PlusIcon aria-hidden /> {t.addMap}
          </Button>
        </div>
      </div>
      {newest !== shown && <NewestState map={newest} hasShown={shown !== undefined} />}
      {/* Keyed by the map: a newer map (or another project) starts afresh, panel and levels. */}
      {shown && (
        <ShownGraph
          key={`${String(projectId)}:${String(shown.id)}`}
          projectId={projectId}
          map={shown}
          spec={spec}
          onSpecChange={onSpecChange}
        />
      )}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{t.addTitle}</DialogTitle>
            <DialogDescription>{t.addDescription}</DialogDescription>
          </DialogHeader>
          <CodeMapSources
            projectId={projectId}
            onAdded={() => {
              setAdding(false)
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** The date and commit of the map the graph comes from. */
function MapLine({ map }: { map: CodeMapSummary }) {
  const t = useT().codeGraph
  const { locale } = useLocale()
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
    new Date(map.createdAt),
  )
  return (
    <p className="m-0 text-[13px] text-muted-foreground">
      {t.mapLine(date, map.commitSha ? map.commitSha.slice(0, 7) : null)}
    </p>
  )
}

/** The newest map when it is not the one shown: being read, or failed. */
function NewestState({ map, hasShown }: { map: CodeMapSummary; hasShown: boolean }) {
  const t = useT().codeGraph
  if (isReading(map.status))
    return (
      <Alert>
        <Spinner aria-hidden />
        <AlertDescription>{hasShown ? t.newerReading : t.reading}</AlertDescription>
      </Alert>
    )
  if (hasShown) return null
  return (
    <Alert variant="destructive">
      <AlertDescription>{t.failed(map.failureReason)}</AlertDescription>
    </Alert>
  )
}

/** The kinds the tab adds to CodeGraph's defaults, named in the app's language. */
function useGraphKinds(): CodeGraphKinds {
  const t = useT().codeGraph.kinds
  return React.useMemo(
    () => ({
      library: { label: t.library, icon: LibraryIcon, shape: 'frame' },
      worker: { label: t.worker, icon: CogIcon },
      command: { label: t.command, icon: TerminalIcon },
      handler: { label: t.handler, icon: ZapIcon },
      domain: { icon: BoxesIcon, shape: 'frame' },
    }),
    [t],
  )
}

/**
 * The height left for the graph under its top edge, so that it fills the window; measured again
 * when the window or what stands above the graph (the texts pass, a notice) changes size.
 */
function useAvailableHeight(target: React.RefObject<HTMLElement | null>): number {
  const [height, setHeight] = React.useState(MIN_GRAPH_HEIGHT)
  React.useEffect(() => {
    const measure = () => {
      const top = (target.current?.getBoundingClientRect().top ?? 0) + window.scrollY
      setHeight(Math.max(MIN_GRAPH_HEIGHT, Math.floor(window.innerHeight - top - BOTTOM_GAP)))
    }
    measure()
    const above = target.current?.parentElement
    const observer = new ResizeObserver(measure)
    if (above) observer.observe(above)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [target])
  return height
}

function ShownGraph({
  projectId,
  map,
  spec,
  onSpecChange,
}: {
  projectId: number
  map: CodeMapSummary
  spec: SpecUrlState
  onSpecChange: (state: SpecUrlState) => void
}) {
  const t = useT().codeGraph
  const graph = useCodeGraph(map.id)
  const texts = useCodeGraphTexts(map.id)
  if (graph.isPending) return <Skeleton className="h-96 w-full" />
  if (graph.isError) {
    const refused = graph.error instanceof TuyauError && graph.error.status === 409
    return (
      <Alert variant="destructive">
        <AlertTitle>{refused ? t.graphRefused : t.loadFailed}</AlertTitle>
        {!refused && (
          <AlertDescription>
            <Button variant="outline" size="sm" onClick={() => void graph.refetch()}>
              {t.retry}
            </Button>
          </AlertDescription>
        )}
      </Alert>
    )
  }
  return (
    <>
      {texts.data && <CodeTextsPass mapId={map.id} texts={texts.data} />}
      {texts.isError && (
        <Alert variant="destructive">
          <AlertDescription>{t.texts.loadFailed}</AlertDescription>
        </Alert>
      )}
      <GraphCanvas
        projectId={projectId}
        map={map}
        overview={graph.data}
        texts={texts.data?.texts}
        spec={spec}
        onSpecChange={onSpecChange}
      />
    </>
  )
}

/** A verdict's evidence opened in the code panel, with the requirement it is for. */
interface EvidenceShown {
  target: CodeTarget
  statement: string
}

function GraphCanvas({
  projectId,
  map,
  overview,
  texts,
  spec: url,
  onSpecChange,
}: {
  projectId: number
  map: CodeMapSummary
  overview: CodeGraphOverview
  texts: Parameters<typeof textsByKey>[0]
  spec: SpecUrlState
  onSpecChange: (state: SpecUrlState) => void
}) {
  const kinds = useGraphKinds()
  const box = React.useRef<HTMLDivElement>(null)
  const height = useAvailableHeight(box)
  const { previousPositions, keep } = useKeptPositions(projectId)
  const [expanded, setExpanded] = React.useState<readonly string[]>([])
  const controls = useGraphControls()
  const [selected, setSelected] = React.useState<string | null>(null)
  const [panel, setPanel] = React.useState<string | null>(null)
  const graphBox = React.useRef<HTMLDivElement>(null)
  const byKey = React.useMemo(() => textsByKey(texts), [texts])
  const { levels, drawn, open } = useOpenedLevels(map.id, overview, byKey)
  const specEnabled = useSpecLayerEnabled()
  const requirementId = specEnabled ? (url.requirement ?? null) : null
  const spec = useSpecGraph({
    projectId,
    enabled: specEnabled,
    nodes: drawn.nodes,
    entries: drawn.entries,
    requirementId,
  })
  const picking = url.pick === true && spec.selected !== undefined
  const [candidate, setCandidate] = React.useState<string | null>(null)
  const [evidence, setEvidence] = React.useState<EvidenceShown | null>(null)
  const { frame, show: showRequirement } = useFramedRequirement({
    spec,
    requirementId,
    reading: levels.loading.length > 0,
    expanded,
    read: open,
    expand: (keys) => {
      setExpanded((prev) => [...new Set([...prev, ...keys])].sort())
    },
    onFramed: setSelected,
    graphBox,
    listView: controls.view === 'list',
    onSpecChange,
  })

  return (
    <div ref={box} className="flex min-w-0 flex-col gap-2">
      <LevelStatus levels={levels} truncated={drawn.truncated} />
      {picking && spec.selected && (
        <PickBanner
          statement={spec.selected.requirement.statement}
          onCancel={() => {
            onSpecChange({ requirement: requirementId ?? undefined })
          }}
        />
      )}
      <div
        className={
          specEnabled
            ? 'grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(15rem,20rem)_minmax(0,1fr)]'
            : 'min-w-0'
        }
      >
        {specEnabled && (
          <RequirementsAside
            spec={spec}
            mapCommit={map.commitSha}
            pick={picking}
            maxHeight={height}
            onSelect={showRequirement}
            onPick={() => {
              if (requirementId !== null) onSpecChange({ requirement: requirementId, pick: true })
            }}
            onShowEvidence={(target, statement) => {
              setEvidence({ target, statement })
            }}
          />
        )}
        <div ref={graphBox} className="min-w-0">
          <DrawnGraph
            // Drawn again from scratch to frame a requirement shown (`useRequirementFrame`).
            key={frame}
            spec={spec}
            edges={drawn.edges}
            kinds={kinds}
            height={height}
            positions={{ previousPositions, keep }}
            selected={selected}
            onSelect={(key) => {
              setSelected(key)
              // In "Link a node" mode, the node chosen is proposed for linking.
              if (key !== null && picking) setCandidate(key)
              else if (key !== null) open([key])
            }}
            expanded={expanded}
            onExpandedChange={(next) => {
              setExpanded(next)
              open(next)
            }}
            controls={controls}
            onOpen={(key) => {
              setSelected(key)
              if (picking) setCandidate(key)
              else {
                setPanel(key)
                open([key])
              }
            }}
          />
        </div>
      </div>
      <GraphNodeSheet
        map={map}
        panel={panel}
        drawn={drawn}
        texts={byKey}
        kinds={kinds}
        spec={spec}
        onClose={() => {
          setPanel(null)
        }}
        onShowRequirement={(id) => {
          setPanel(null)
          showRequirement(id)
        }}
      />
      <SpecDialogs
        projectId={projectId}
        mapId={map.id}
        spec={spec}
        nodes={spec.nodes}
        candidate={candidate}
        evidence={evidence}
        onCandidateDone={(linked) => {
          setCandidate(null)
          if (linked) showRequirement(requirementId)
          // Cancelled: unselected, so that choosing the same node asks again.
          else setSelected(null)
        }}
        onEvidenceClose={() => {
          setEvidence(null)
        }}
      />
    </div>
  )
}

/**
 * The levels opened so far and the graph they draw, and `open`: reads the level of the nodes that
 * hold one (applications, modules), once each. A functional update: a search pick opens the
 * groups around a node and selects it in one handler, and neither call may overwrite the other.
 */
function useOpenedLevels(
  mapId: number,
  overview: CodeGraphOverview,
  texts: ReturnType<typeof textsByKey>,
) {
  const [opened, setOpened] = React.useState<readonly string[]>([])
  const levels = useCodeGraphLevels(mapId, opened)
  const drawn = React.useMemo(
    () => drawnCodeGraph(overview, levels.levels, texts),
    [overview, levels.levels, texts],
  )
  const open = (keys: readonly string[]) => {
    const levelled = keys.filter((key) => {
      const node = drawn.entries.get(key)?.node
      return node !== undefined && opensALevel(node.kind)
    })
    if (levelled.length === 0) return
    setOpened((prev) => {
      const fresh = levelled.filter((key) => !prev.includes(key))
      return fresh.length ? [...prev, ...fresh] : prev
    })
  }
  return { levels, drawn, open }
}

/**
 * CodeGraph's view, kind filters and neighbourhood focus, owned by the tab rather than by
 * CodeGraph, so that the remount which frames a requirement keeps them. Its search (a dialog
 * opened by ⌘K, closed by a pick) has no prop: it is not kept, and needs not be.
 */
function useGraphControls() {
  const [view, setView] = React.useState<CodeGraphView | undefined>(undefined)
  const [filters, setFilters] = React.useState<CodeGraphFilters>({})
  const [focus, setFocus] = React.useState<string | null>(null)
  return {
    view,
    onViewChange: setView,
    filters,
    onFiltersChange: setFilters,
    focus,
    onFocusChange: setFocus,
  }
}

/** CodeGraph with the layer's nodes, statuses and path, and the app's kinds and kept positions. */
function DrawnGraph({
  spec,
  edges,
  kinds,
  height,
  positions,
  controls: { view, ...controls },
  ...state
}: {
  spec: SpecGraph
  edges: CodeGraphEdge[]
  kinds: CodeGraphKinds
  height: number
  positions: ReturnType<typeof useKeptPositions>
  controls: ReturnType<typeof useGraphControls>
} & Required<
  Pick<CodeGraphProps, 'selected' | 'onSelect' | 'expanded' | 'onExpandedChange' | 'onOpen'>
>) {
  const t = useT().codeGraph
  return (
    <CodeGraph
      nodes={spec.nodes}
      edges={edges}
      kinds={kinds}
      {...(spec.statuses ? { statuses: spec.statuses } : {})}
      path={spec.focus?.path ?? null}
      label={t.graphLabel}
      height={height}
      previousPositions={positions.previousPositions}
      onLayout={positions.keep}
      // TODO(coreloom-ui#115, https://github.com/Eldenn/coreloom-ui/issues/115): React Flow
      // draws each node with an inline `pointer-events: none`
      // (CodeGraph's nodes are neither selectable nor draggable and it passes no node handler),
      // so a pointer could not reach a node's buttons. Until CodeGraph sets
      // `style.pointerEvents: 'all'` on its nodes, this public `className` lets its buttons take
      // the pointer again (a child with `pointer-events: auto` does, under a `none` parent).
      className="[&_button]:pointer-events-auto"
      {...(view ? { view } : {})}
      {...controls}
      {...state}
    />
  )
}

/** A node's side panel, with the requirements that touch it while the layer is on. */
function GraphNodeSheet({
  map,
  panel,
  drawn,
  texts,
  kinds,
  spec,
  onClose,
  onShowRequirement,
}: {
  map: CodeMapSummary
  panel: string | null
  drawn: ReturnType<typeof drawnCodeGraph>
  texts: ReturnType<typeof textsByKey>
  kinds: CodeGraphKinds
  spec: SpecGraph
  onClose: () => void
  onShowRequirement: (requirementId: number) => void
}) {
  const coreloomKinds: Partial<Record<string, string>> = useCoreloomI18n().messages.codeGraph.kinds
  const kind = drawn.nodes.find((node) => node.key === panel)?.kind ?? ''
  // A requirement chosen here moves the focus itself (`useFramedRequirement`): Radix must not put
  // it back on the node that opened the panel once it closes.
  const chose = React.useRef(false)
  return (
    <CodeNodeSheet
      mapId={map.id}
      origin={{ repositoryUrl: map.repositoryUrl, commitSha: map.commitSha }}
      nodeKey={panel}
      entry={panel === null ? undefined : drawn.entries.get(panel)}
      text={panel === null ? undefined : texts.get(panel)}
      kindLabel={kinds[kind]?.label ?? coreloomKinds[kind] ?? kind}
      onClose={onClose}
      onCloseAutoFocus={(event) => {
        if (!chose.current) return
        chose.current = false
        event.preventDefault()
      }}
    >
      {spec.ready && panel !== null && (
        <NodeRequirements
          coverage={spec.layer?.nodes.get(panel)}
          requirements={spec.requirements}
          onShow={(id) => {
            chose.current = true
            onShowRequirement(id)
          }}
        />
      )}
    </CodeNodeSheet>
  )
}

/** What is being read of the graph, what failed (with a retry) and what was left out. */
function LevelStatus({
  levels,
  truncated,
}: {
  levels: ReturnType<typeof useCodeGraphLevels>
  truncated: boolean
}) {
  const t = useT().codeGraph
  return (
    <div className="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
      <p role="status" className="m-0">
        {levels.loading.length > 0 ? t.levelLoading : ''}
      </p>
      {levels.failed.length > 0 && (
        <p role="alert" className="m-0 flex items-center gap-2 text-destructive">
          {t.levelFailed}
          <Button variant="outline" size="sm" onClick={levels.retry}>
            {t.retry}
          </Button>
        </p>
      )}
      {truncated && <p className="m-0">{t.truncated}</p>}
    </div>
  )
}

/** The code panel of a verdict's evidence, and the confirmation of a node chosen to link. */
function SpecDialogs({
  projectId,
  mapId,
  spec,
  nodes,
  candidate,
  evidence,
  onCandidateDone,
  onEvidenceClose,
}: {
  projectId: number
  mapId: number
  spec: SpecGraph
  nodes: readonly { key: string; label: string; kind: string }[]
  candidate: string | null
  evidence: { target: CodeTarget; statement: string } | null
  onCandidateDone: (linked: boolean) => void
  onEvidenceClose: () => void
}) {
  const node = candidate === null ? undefined : nodes.find((item) => item.key === candidate)
  return (
    <>
      <EvidenceSheet mapId={mapId} evidence={evidence} onClose={onEvidenceClose} />
      {spec.selected && (
        <PickConfirm
          projectId={projectId}
          requirement={spec.selected.requirement}
          candidate={
            candidate === null
              ? null
              : { key: candidate, label: node?.label ?? candidate, kind: node?.kind ?? '' }
          }
          onCancel={() => {
            onCandidateDone(false)
          }}
          onLinked={() => {
            onCandidateDone(true)
          }}
        />
      )}
    </>
  )
}
