import type { ArchitectureGraph, CodeMap as CodeMapValue } from '@coreloom-uml/codemap'
import type { CodeRuleNode } from '@coreloom-uml/llm'
import { isRepositoryPath } from '#app/github/services/github-api'

/*
 * What a rule pass reads of one business module: its validators, guards, routes and jobs, taken
 * from the stored map and its code graph (structure only, never source). A business module is a
 * `domain` node of the graph or, in an application that declares none, one of the graph's folder
 * modules (`module` nodes keyed `<folder>/`): both are the units the graph groups code by. A map
 * node belongs to the deepest unit whose folder holds its file, as the graph places it. Routes
 * and jobs are the graph's processes of the module, read at their entry (the route's handler, the
 * job's class), keyed by the process's key; validators and guards are the map's own nodes.
 */

/** The graph's kinds a pass runs on. */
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

/** The deepest module whose folder holds `path`, among `modules` (folders). */
function ownerOf(path: string, folders: readonly string[]): string | undefined {
  let best: string | undefined
  for (const folder of folders) {
    if (path.startsWith(`${folder}/`) && (best === undefined || folder.length > best.length)) {
      best = folder
    }
  }
  return best
}

/**
 * The nodes a pass reads in each module of `graph`, by module key: validators, guards, routes,
 * jobs (in that order, each by key), each with a file of the repository. Pure, deterministic.
 */
export function ruleNodesByModule(
  map: CodeMapValue,
  graph: ArchitectureGraph,
): ReadonlyMap<string, CodeRuleNode[]> {
  const modules = graph.nodes.filter(
    (node) => MODULE_KINDS.has(node.kind) && node.path !== undefined,
  )
  const keyOfFolder = new Map(modules.map((node) => [node.path as string, node.key]))
  const folders = [...keyOfFolder.keys()]
  const byModule = new Map<string, Map<string, CodeRuleNode>>(
    modules.map((node) => [node.key, new Map()]),
  )
  const add = (moduleKey: string | undefined, node: CodeRuleNode) => {
    if (moduleKey === undefined || !isRepositoryPath(node.path)) return
    const held = byModule.get(moduleKey)
    if (held && !held.has(node.key)) held.set(node.key, node)
  }
  for (const process of graph.processes) {
    if (process.kind !== 'route' && process.kind !== 'job') continue
    const entry = process.steps[0]
    if (!process.parent || !byModule.has(process.parent) || entry?.path === undefined) continue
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
      node.kind === 'validator' || node.kind === 'guard' || node.kind === 'route'
        ? node.kind
        : node.entry === 'job'
          ? 'job'
          : undefined
    if (kind === undefined) continue
    const folder = ownerOf(node.path, folders)
    add(folder === undefined ? undefined : keyOfFolder.get(folder), {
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

/** Every module of `graph` a pass may be asked for, by key, with what it would read. Pure. */
export function ruleModules(
  graph: ArchitectureGraph,
  nodes: ReadonlyMap<string, readonly CodeRuleNode[]>,
): RuleModule[] {
  return graph.nodes
    .filter((node) => MODULE_KINDS.has(node.kind) && node.path !== undefined)
    .map((node) => {
      const own = nodes.get(node.key) ?? []
      const count = (kind: CodeRuleNode['kind']) => own.filter((held) => held.kind === kind).length
      return {
        key: node.key,
        kind: node.kind as RuleModule['kind'],
        name: node.name,
        path: node.path as string,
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
