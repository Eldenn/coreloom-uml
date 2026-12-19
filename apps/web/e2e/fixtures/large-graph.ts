// A large code graph for the performance spec, near the API's list limits (`CODE_GRAPH_LIMITS` of
// `apps/api/app/code-graphs/constants/code-graph.ts`: 1,000 nodes and 4,000 edges an answer, 200
// processes an opened node): ten applications holding 980 modules between them, the stores and
// services, and one module whose level holds 300 entities and 200 processes. Deterministic.
import type { CodeGraphLevel, CodeGraphOverview } from '../../src/lib/code-graph-view'
import { MAP_ID } from './code-graph'

export const LARGE_LIMITS = { nodes: 1000, edges: 4000, processes: 200 } as const

const APPS = 10
const STORES = ['postgres', 'redis', 'object-storage']
const SERVICES = ['e2b', 'stripe', 'github', 'sendgrid', 'openai', 'linkup', 'sentry']
const MODULES = LARGE_LIMITS.nodes - APPS - STORES.length - SERVICES.length

const appKey = (a: number) => `app:apps/app-${String(a).padStart(2, '0')}`
const moduleKey = (m: number) =>
  `domain:apps/app-${String(m % APPS).padStart(2, '0')}/app/module-${String(m).padStart(4, '0')}`

/** The application holding the most modules, and the module opened in the spec. */
export const BIG_APP = appKey(0)
export const BIG_APP_LABEL = 'app-00'
export const BIG_MODULE = moduleKey(0)
export const BIG_MODULE_LABEL = 'module-0000'

function overviewNodes(): CodeGraphOverview['nodes'] {
  const nodes: CodeGraphOverview['nodes'] = []
  for (let a = 0; a < APPS; a++)
    nodes.push({
      key: appKey(a),
      kind: 'application',
      name: `app-${String(a).padStart(2, '0')}`,
      path: `apps/app-${String(a).padStart(2, '0')}/`,
      level: 'framework',
    })
  for (const store of STORES) nodes.push({ key: `system:${store}`, kind: 'store', name: store })
  for (const service of SERVICES)
    nodes.push({ key: `system:${service}`, kind: 'service', name: service })
  for (let m = 0; m < MODULES; m++)
    nodes.push({
      key: moduleKey(m),
      kind: 'domain',
      name: `module-${String(m).padStart(4, '0')}`,
      parent: appKey(m % APPS),
      path: `apps/app-${String(m % APPS).padStart(2, '0')}/app/module-${String(m).padStart(4, '0')}/`,
      counts: { files: 10, routes: 5, jobs: 1, processes: 6, entities: 3 },
    })
  return nodes
}

function overviewEdges(): CodeGraphOverview['edges'] {
  const edges: CodeGraphOverview['edges'] = []
  const add = (from: string, to: string, kind: CodeGraphOverview['edges'][number]['kind']) => {
    if (edges.length < LARGE_LIMITS.edges)
      edges.push({ from, to, kind, count: 1 + (edges.length % 7) })
  }
  for (let a = 0; a < APPS; a++) {
    for (const store of STORES) add(appKey(a), `system:${store}`, 'stores')
    add(appKey(a), `system:${SERVICES[a % SERVICES.length] ?? 'e2b'}`, 'calls')
  }
  // Each module depends on a few others of its application, and reaches a store.
  for (let m = 0; m < MODULES; m++) {
    for (const step of [APPS, 2 * APPS, 3 * APPS])
      if (m + step < MODULES) add(moduleKey(m), moduleKey(m + step), 'depends')
    add(moduleKey(m), `system:${STORES[m % STORES.length] ?? 'postgres'}`, 'stores')
  }
  return edges
}

export const largeOverview: CodeGraphOverview = {
  codeMapId: MAP_ID,
  nodes: overviewNodes(),
  edges: overviewEdges(),
  truncated: false,
}

const ENTITIES = 300

export const bigModuleLevel: CodeGraphLevel = {
  element: null,
  codeMapId: MAP_ID,
  node: {
    key: BIG_MODULE,
    kind: 'domain',
    name: BIG_MODULE_LABEL,
    parent: BIG_APP,
    path: 'apps/app-00/app/module-0000/',
  },
  children: Array.from({ length: ENTITIES }, (_, e) => ({
    key: `table:apps/app-00 table_${String(e).padStart(3, '0')}`,
    kind: 'entity' as const,
    name: `Entity${String(e).padStart(3, '0')}`,
    parent: BIG_MODULE,
    path: `apps/app-00/app/module-0000/models/entity-${String(e)}.ts`,
    line: 1,
  })),
  processes: Array.from({ length: LARGE_LIMITS.processes }, (_, p) => ({
    key: `route:apps/app-00 GET /things-${String(p).padStart(3, '0')}`,
    kind: 'route' as const,
    name: `ThingsController.action${String(p).padStart(3, '0')}`,
    parent: BIG_MODULE,
    route: { method: 'GET' as const, path: `/things-${String(p).padStart(3, '0')}` },
    steps: [
      {
        key: `apps/app-00/app/module-0000/controllers/things.ts#ThingsController.action${String(p)}`,
        name: `ThingsController.action${String(p)}`,
        depth: 0,
        path: 'apps/app-00/app/module-0000/controllers/things.ts',
        line: 10 + p,
      },
    ],
    stepOrder: 'key' as const,
  })),
  edges: Array.from({ length: ENTITIES }, (_, e) => ({
    from: `table:apps/app-00 table_${String(e).padStart(3, '0')}`,
    to: 'system:postgres',
    kind: 'stores' as const,
    count: 1,
  })),
  truncated: false,
}
