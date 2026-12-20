import {
  type ArchitectureGraph,
  type CodeMap as CodeMapValue,
  isTestPath,
} from '@coreloom-uml/codemap'
import type { CodeRuleNode } from '@coreloom-uml/llm'
import { isRepositoryPath } from '#app/github/services/github-api'

/*
 * What a rule pass reads of one business module: its validators, guards, routes and jobs, taken
 * from the stored map and its code graph (structure only, never source). A business module is a
 * `domain` node of the graph or, in an application that declares none, one of the graph's folder
 * modules (`module` nodes keyed `<folder>/`): both are the units the graph groups code by. A map
 * node belongs to the deepest module whose folder holds its file, found by walking up the file's
 * folders (O(depth), never a scan of every module). Routes and jobs are the graph's processes of
 * the module, read at their entry (the route's handler, the job's class), keyed by the process's
 * key: a map's `route` node is never placed by its folder (it is declared where the router is,
 * `start/routes.ts`, not in the module). Validators, guards and the map's jobs are its own nodes.
 * Tests and paths that are not of the repository (`isRepositoryPath`) are never read.
 */

const MODULE_KINDS: ReadonlySet<string> = new Set(['domain', 'module'])

/** A module a pass can run on, as the module list shows it. */
export type RuleModule = {
  key: string
  kind: 'domain' | 'module'
  name: string
  path: string
  /** Its nodes a pass reads, by kind; a module with none is listed but cannot be read. */
  nodes: { validators: number; guards: number; routes: number; jobs: number }
}

const ORDER: Record<CodeRuleNode['kind'], number> = { validator: 0, guard: 1, route: 2, job: 3 }

type GraphNode = ArchitectureGraph['nodes'][number]
type ModuleNode = GraphNode & { kind: 'domain' | 'module'; path: string }

function isModule(node: GraphNode): node is ModuleNode {
  return MODULE_KINDS.has(node.kind) && node.path !== undefined
}

/** A path a pass may read: of the repository, not a test. */
const readable = (path: string) => isRepositoryPath(path) && !isTestPath(path)

/** The key of the deepest module whose folder holds `path`, walking up its folders. */
function ownerOf(path: string, keyOfFolder: ReadonlyMap<string, string>): string | undefined {
  for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) {
    const key = keyOfFolder.get(path.slice(0, at))
    if (key !== undefined) return key
  }
  return undefined
}

/**
 * The nodes a pass reads in each module of `graph` (only `only`'s when given), by module key:
 * validators, guards, routes, jobs (in that order, each by key). Pure, deterministic, linear in the
 * map and the graph (times a path's depth).
 */
export function ruleNodesByModule(
  map: CodeMapValue,
  graph: ArchitectureGraph,
  only?: string,
): ReadonlyMap<string, CodeRuleNode[]> {
  const modules = graph.nodes.filter(isModule)
  const keyOfFolder = new Map(modules.map((node) => [node.path, node.key]))
  const byModule = new Map<string, Map<string, CodeRuleNode>>(
    modules
      .filter((node) => only === undefined || node.key === only)
      .map((node) => [node.key, new Map()]),
  )
  const add = (moduleKey: string | undefined, node: CodeRuleNode) => {
    if (moduleKey === undefined || !readable(node.path)) return
    const held = byModule.get(moduleKey)
    if (held && !held.has(node.key)) held.set(node.key, node)
  }
  for (const process of graph.processes) {
    if (process.kind !== 'route' && process.kind !== 'job') continue
    const entry = process.steps[0]
    if (!process.parent || entry?.path === undefined) continue
    add(process.parent, {
      key: process.key,
      kind: process.kind,
      name: process.name,
      path: entry.path,
      ...(entry.line !== undefined ? { line: entry.line } : {}),
    })
  }
  for (const node of map.nodes) {
    if (node.path === undefined) continue
    const kind =
      node.kind === 'validator' || node.kind === 'guard'
        ? node.kind
        : node.entry === 'job'
          ? 'job'
          : undefined
    if (kind === undefined) continue
    add(ownerOf(node.path, keyOfFolder), {
      key: node.key,
      kind,
      name: node.name,
      path: node.path,
      ...(node.line !== undefined ? { line: node.line } : {}),
    })
  }
  return new Map(
    [...byModule].map(([key, nodes]) => [
      key,
      [...nodes.values()].sort(
        (a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
      ),
    ]),
  )
}

/**
 * `nodes` taken one of each kind in turn (a validator, a guard, a route, a job, then the next of
 * each), so that the files read first, within `RULE_PASS_LIMITS.files`, cover every kind. Pure.
 */
export function roundRobinByKind(nodes: readonly CodeRuleNode[]): CodeRuleNode[] {
  const byKind = (Object.keys(ORDER) as CodeRuleNode['kind'][]).map((kind) =>
    nodes.filter((node) => node.kind === kind),
  )
  const longest = Math.max(0, ...byKind.map((list) => list.length))
  const order: CodeRuleNode[] = []
  for (let index = 0; index < longest; index += 1) {
    for (const list of byKind) {
      const node = list[index]
      if (node) order.push(node)
    }
  }
  return order
}

/** Every module of `graph` a pass may be asked for, by key, with what it would read. Pure. */
export function ruleModules(
  graph: ArchitectureGraph,
  nodes: ReadonlyMap<string, readonly CodeRuleNode[]>,
): RuleModule[] {
  return graph.nodes
    .filter(isModule)
    .map((node) => {
      const own = nodes.get(node.key) ?? []
      const count = (kind: CodeRuleNode['kind']) => own.filter((held) => held.kind === kind).length
      return {
        key: node.key,
        kind: node.kind,
        name: node.name,
        path: node.path,
        nodes: {
          validators: count('validator'),
          guards: count('guard'),
          routes: count('route'),
          jobs: count('job'),
        },
      }
    })
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}
