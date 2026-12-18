import type { ArchitectureGraph, GraphNode, GraphProcess } from './code-graph-levels.ts'

/*
 * What the owner's model reads to write the texts of the code graph (a name and a sentence per
 * business module and per process), taken from the graph's STRUCTURE only: names, paths, routes
 * with their verb and path, tables and their columns, the modules a module depends on, the stores
 * and services it reaches, and the tree of calls of a process. Never a line of source code: the
 * graph holds none. Each subject carries the fingerprint of exactly what it holds, so that a text
 * is written again only where what the model read has changed.
 */

/** Bounds of a subject: past them, the rest is left out (and is not in the fingerprint). */
export const TEXT_SUBJECT_LIMITS = {
  /** Steps of a process, from its entry in pre-order, and their depth below it. */
  steps: 60,
  depth: 4,
  /** Entities of a module, and columns of an entity. */
  entities: 30,
  fields: 30,
  /** Processes of a module (their names and routes). */
  processes: 40,
  /** Modules a module depends on or is used by, stores and services it reaches. */
  neighbours: 30,
} as const

export type ModuleTextSubject = {
  key: string
  name: string
  path?: string
  /** The application (or library) the module is part of. */
  application?: string
  counts?: { files: number; routes: number; jobs: number; processes: number; entities: number }
  entities: { name: string; fields: string[] }[]
  processes: { name: string; route?: string }[]
  dependsOn: string[]
  usedBy: string[]
  /** Stores and outside services it reaches (`stores`, `calls`). */
  reaches: string[]
  fingerprint: string
}

export type ProcessTextSubject = {
  key: string
  /** The process's own name: its route (`POST /projects/:id/code-maps`) or its entry's name. */
  name: string
  entryKind: string
  route?: string
  /** The module (or application) it belongs to. */
  module?: string
  /** The tree of calls, in pre-order; `depth` 0 is the entry. Siblings by key, not call order. */
  steps: { name: string; path?: string; depth: number }[]
  fingerprint: string
}

export type TextSubjects = { modules: ModuleTextSubject[]; processes: ProcessTextSubject[] }

const MODULE_KINDS: ReadonlySet<GraphNode['kind']> = new Set(['domain', 'module'])

/**
 * The fingerprint of a subject's structure: FNV-1a (64 bits) of its canonical JSON, in hex. It
 * tells a change of what the model read from no change; it is not a security hash (a collision
 * only leaves a text not offered again). Pure and dependency-free, so it runs wherever the
 * package does.
 */
export function structureFingerprint(value: unknown): string {
  const text = JSON.stringify(value)
  let hash = 0xcbf29ce484222325n
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index))
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn
  }
  return hash.toString(16).padStart(16, '0')
}

const sortedNames = (names: Iterable<string>) =>
  [...new Set(names)].sort().slice(0, TEXT_SUBJECT_LIMITS.neighbours)

const routeText = (process: GraphProcess) =>
  process.route ? `${process.route.method} ${process.route.path}` : undefined

function withFingerprint<T extends object>(subject: T): T & { fingerprint: string } {
  return { ...subject, fingerprint: structureFingerprint(subject) }
}

/** Pushes `value` onto the list of `key` in `index`. */
function push<T>(index: Map<string, T[]>, key: string | undefined, value: T): void {
  if (key === undefined) return
  const list = index.get(key)
  if (list) list.push(value)
  else index.set(key, [value])
}

/**
 * The subjects of a graph's texts, sorted by key: every business module (`domain` or folder
 * `module`) and every process. Pure: the same graph gives the same subjects and fingerprints.
 * A module's fingerprint changes when its name, path, counts, entities, processes or the modules
 * and stores around it change; a process's when its route, its module or its tree of calls does.
 * Line numbers and the code inside a function are not part of it: the texts are written from the
 * structure, which they still describe after such a change. Linear in the graph: nodes,
 * processes and edges are indexed once, by parent, by `from` and by `to`.
 */
export function textSubjects(graph: ArchitectureGraph): TextSubjects {
  const byKey = new Map(graph.nodes.map((node) => [node.key, node]))
  const nameOf = (key: string | undefined) => (key ? byKey.get(key)?.name : undefined)
  const isModule = (key: string) => {
    const kind = byKey.get(key)?.kind
    return kind !== undefined && MODULE_KINDS.has(kind)
  }

  const entitiesOf = new Map<string, GraphNode[]>()
  for (const node of graph.nodes) if (node.kind === 'entity') push(entitiesOf, node.parent, node)
  const processesOf = new Map<string, GraphProcess[]>()
  for (const process of graph.processes) push(processesOf, process.parent, process)
  const dependsOn = new Map<string, string[]>()
  const usedBy = new Map<string, string[]>()
  const reaches = new Map<string, string[]>()
  for (const edge of graph.edges) {
    if (edge.kind === 'depends' && isModule(edge.to) && isModule(edge.from)) {
      push(dependsOn, edge.from, edge.to)
      push(usedBy, edge.to, edge.from)
    } else if (edge.kind === 'depends' && isModule(edge.to)) {
      push(dependsOn, edge.from, edge.to)
    } else if (edge.kind === 'stores' || edge.kind === 'calls') {
      push(reaches, edge.from, edge.to)
    }
  }
  const named = (keys: readonly string[] | undefined) =>
    sortedNames((keys ?? []).flatMap((key) => nameOf(key) ?? []))

  const modules = graph.nodes
    .filter((node) => MODULE_KINDS.has(node.kind))
    .map((node): ModuleTextSubject => {
      const entities = (entitiesOf.get(node.key) ?? [])
        .slice(0, TEXT_SUBJECT_LIMITS.entities)
        .map((entity) => ({
          name: entity.name,
          fields: (entity.fields ?? [])
            .slice(0, TEXT_SUBJECT_LIMITS.fields)
            .map((field) => (field.type ? `${field.name} ${field.type}` : field.name)),
        }))
      const processes = (processesOf.get(node.key) ?? [])
        .slice(0, TEXT_SUBJECT_LIMITS.processes)
        .map((process) => {
          const route = routeText(process)
          return route ? { name: process.name, route } : { name: process.name }
        })
      return withFingerprint({
        key: node.key,
        name: node.name,
        ...(node.path ? { path: node.path } : {}),
        ...(nameOf(node.parent) ? { application: nameOf(node.parent) } : {}),
        ...(node.counts ? { counts: node.counts } : {}),
        entities,
        processes,
        dependsOn: named(dependsOn.get(node.key)),
        usedBy: named(usedBy.get(node.key)),
        reaches: named(reaches.get(node.key)),
      })
    })

  const processes = graph.processes.map((process): ProcessTextSubject => {
    const route = routeText(process)
    const module = nameOf(process.parent)
    return withFingerprint({
      key: process.key,
      name: process.name,
      entryKind: process.kind,
      ...(route ? { route } : {}),
      ...(module ? { module } : {}),
      steps: process.steps
        .filter((step) => step.depth <= TEXT_SUBJECT_LIMITS.depth)
        .slice(0, TEXT_SUBJECT_LIMITS.steps)
        .map((step) =>
          step.path
            ? { name: step.name, path: step.path, depth: step.depth }
            : { name: step.name, depth: step.depth },
        ),
    })
  })

  const byKeyOrder = (a: { key: string }, b: { key: string }) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : 0
  return { modules: modules.sort(byKeyOrder), processes: processes.sort(byKeyOrder) }
}
