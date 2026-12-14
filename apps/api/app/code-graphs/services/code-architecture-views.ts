import type { ArchitectureGraph, GraphEdge, GraphNode } from '@coreloom-uml/codemap'
import type { C4Boundary, C4Diagram, C4Element, C4Relation } from '@coreloom-uml/uml'
import { DIAGRAM_TITLE_MAX_LENGTH } from '#app/diagrams/constants/diagram'

/**
 * Bounds of the generated views: an element past `elementsPerView` is left out (the
 * applications, workers and stores of a view first, then the outside services; a component view
 * keeps its modules holding the most), with its relations; past `componentViews` applications,
 * the others get no component view.
 */
export const CODE_ARCHITECTURE_LIMITS = {
  elementsPerView: 40,
  relationsPerView: 120,
  componentViews: 20,
} as const

/** One generated view: its title, which is how the next map finds it again, and its content. */
export type GeneratedView = { title: string; content: C4Diagram }

/** The title of a component view starts with this: how the next map tells the views it made. */
export const COMPONENT_VIEW_PREFIX = 'Components: '

export const CODE_VIEW_TITLES = {
  context: 'System context',
  containers: 'Containers',
  components: (application: string) =>
    `${COMPONENT_VIEW_PREFIX}${application}`.slice(0, DIAGRAM_TITLE_MAX_LENGTH),
} as const

/**
 * Component view titles unique within one map: two applications of the same name (or whose
 * titles are cut to the same) are told apart by their folder, then by a number.
 */
function uniqueTitles(applications: readonly GraphNode[]): Map<string, string> {
  const count = new Map<string, number>()
  for (const application of applications) {
    const title = CODE_VIEW_TITLES.components(application.name)
    count.set(title, (count.get(title) ?? 0) + 1)
  }
  const titles = new Map<string, string>()
  const taken = new Set<string>()
  for (const application of applications) {
    let title = CODE_VIEW_TITLES.components(application.name)
    if ((count.get(title) ?? 0) > 1) {
      title = CODE_VIEW_TITLES.components(`${application.name} (${application.path ?? '.'})`)
    }
    const base = title
    for (let suffix = 2; taken.has(title); suffix += 1) {
      const tail = ` #${suffix}`
      title = `${base.slice(0, DIAGRAM_TITLE_MAX_LENGTH - tail.length)}${tail}`
    }
    taken.add(title)
    titles.set(application.key, title)
  }
  return titles
}

const SYSTEM_ID = 'system'

const RELATION_LABELS: Record<GraphEdge['kind'], string> = {
  uses: 'uses',
  depends: 'depends on',
  stores: 'reads and writes',
  calls: 'calls',
  runs: 'runs its jobs in',
}

/** A diagram id for each graph key: letters, digits and `_`, unique, the same on every map. */
function idsOf(keys: readonly string[]): Map<string, string> {
  const ids = new Map<string, string>()
  const taken = new Set([SYSTEM_ID])
  for (const key of [...keys].sort()) {
    const base = key.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'node'
    let id = base
    for (let suffix = 2; taken.has(id); suffix += 1) id = `${base}_${suffix}`
    taken.add(id)
    ids.set(key, id)
  }
  return ids
}

function element(node: GraphNode, id: string, boundary?: string): C4Element {
  const store = node.kind === 'store'
  const service = node.kind === 'service'
  const counts = node.counts
  const description = counts
    ? `${counts.routes} routes, ${counts.jobs} jobs, ${counts.entities} entities`
    : undefined
  return {
    id,
    kind: service
      ? 'system'
      : node.kind === 'domain' || node.kind === 'module'
        ? 'component'
        : 'container',
    label: node.name,
    ...(description ? { description } : {}),
    ...(node.path ? { technology: node.path } : {}),
    ...(service ? { external: true } : {}),
    ...(store ? { shape: 'database' as const } : {}),
    ...(boundary ? { boundary } : {}),
  }
}

/** The view of `nodes` (cut to the limit) with the edges of the graph between them. */
function view(
  graph: ArchitectureGraph,
  level: C4Diagram['level'],
  title: string,
  nodes: readonly GraphNode[],
  options: { boundary?: C4Boundary; inside?: (node: GraphNode) => boolean },
): GeneratedView {
  const kept = nodes.slice(0, CODE_ARCHITECTURE_LIMITS.elementsPerView)
  const ids = idsOf(kept.map((node) => node.key))
  const elements = kept.map((node) =>
    element(
      node,
      ids.get(node.key) as string,
      options.boundary && options.inside?.(node) ? options.boundary.id : undefined,
    ),
  )
  const relations: C4Relation[] = graph.edges
    .filter((edge) => ids.has(edge.from) && ids.has(edge.to))
    .slice(0, CODE_ARCHITECTURE_LIMITS.relationsPerView)
    .map((edge) => ({
      from: ids.get(edge.from) as string,
      to: ids.get(edge.to) as string,
      label: RELATION_LABELS[edge.kind],
    }))
  return {
    title,
    content: {
      kind: 'c4',
      level,
      title,
      elements,
      ...(options.boundary ? { boundaries: [options.boundary] } : {}),
      relations,
    },
  }
}

const weight = (node: GraphNode) =>
  (node.counts?.processes ?? 0) + (node.counts?.entities ?? 0) + (node.counts?.files ?? 0)

/**
 * The views of the "Code" architecture, from a code graph, without a model: the system context
 * (the system and the outside services it calls), the containers (applications, workers and
 * stores inside the system, the outside services beside it; libraries are code, not containers,
 * and are left out) and one component view per application (its modules, and the stores and
 * services they reach). Ids are made from the graph's keys, so a view keeps its ids, and so the
 * positions the owner gave its elements, from one map to the next.
 */
export function codeArchitectureViews(
  graph: ArchitectureGraph,
  systemName: string,
): GeneratedView[] {
  const of = (kind: GraphNode['kind']) => graph.nodes.filter((node) => node.kind === kind)
  const services = of('service')
  const reached = (from: ReadonlySet<string>) =>
    new Set(graph.edges.filter((edge) => from.has(edge.from)).map((edge) => edge.to))

  const systemLevel = new Set(
    [...of('application'), ...of('library'), ...of('worker')].map((node) => node.key),
  )
  const calledServices = services.filter((service) => reached(systemLevel).has(service.key))
  const contextServices = calledServices.slice(0, CODE_ARCHITECTURE_LIMITS.elementsPerView - 1)
  const serviceIds = idsOf(contextServices.map((service) => service.key))
  const context: GeneratedView = {
    title: CODE_VIEW_TITLES.context,
    content: {
      kind: 'c4',
      level: 'context',
      title: CODE_VIEW_TITLES.context,
      elements: [
        { id: SYSTEM_ID, kind: 'system', label: systemName },
        ...contextServices.map((service) =>
          element(service, serviceIds.get(service.key) as string),
        ),
      ],
      relations: contextServices.map((service) => ({
        from: SYSTEM_ID,
        to: serviceIds.get(service.key) as string,
        label: RELATION_LABELS.calls,
      })),
    },
  }

  const boundary: C4Boundary = { id: SYSTEM_ID, label: systemName, kind: 'system' }
  const containers = view(
    graph,
    'container',
    CODE_VIEW_TITLES.containers,
    [...of('application'), ...of('worker'), ...of('store'), ...calledServices],
    { boundary, inside: (node) => node.kind !== 'service' },
  )

  const applications = of('application').slice(0, CODE_ARCHITECTURE_LIMITS.componentViews)
  const titles = uniqueTitles(applications)
  const components = applications.map((application) => {
    const units = graph.nodes
      .filter((node) => node.parent === application.key)
      .filter((node) => node.kind === 'domain' || node.kind === 'module')
      .sort((a, b) => weight(b) - weight(a) || (a.key < b.key ? -1 : 1))
    const around = reached(new Set(units.map((unit) => unit.key)))
    const outside = graph.nodes.filter(
      (node) => (node.kind === 'store' || node.kind === 'service') && around.has(node.key),
    )
    return view(graph, 'component', titles.get(application.key) as string, [...units, ...outside], {
      boundary: { id: SYSTEM_ID, label: application.name, kind: 'container' },
      inside: (node) => node.kind === 'domain' || node.kind === 'module',
    })
  })
  return [context, containers, ...components]
}
