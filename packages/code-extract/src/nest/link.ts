import type { RouteFact, SymbolRef } from '../facts.ts'
import { type Context, codeKey, type ReadFile, resolveRef } from '../link-context.ts'
import type { ProjectLayout } from '../project.ts'
import { joinNestPath } from './routes.ts'

/**
 * Links what the NestJS readers found: each route gets its application's global prefix, a
 * `guards` edge from every guard it goes through (its own, then the application's) and a
 * `validates` edge from every DTO its handler takes; a DTO `references` the enum its `@IsEnum`
 * names; a processor is a job (`entry: 'job'`), and a job added to its queue `dispatches` it.
 * The domains of a NestJS application are the folders of its `@Module` classes (`nestDomains`).
 */

type GlobalGuard = SymbolRef & { from: string }

export type NestApps = {
  /** Package folder → its global prefix; `null` when two files set different ones. */
  prefixes: Map<string, string | null>
  /** Package folder → guards on every route (each written in `from`). */
  guards: Map<string, GlobalGuard[]>
  /** Package folder → queue name → the processor class of it. */
  processors: Map<string, Map<string, { file: string; className: string }>>
}

/** What every file of each package says of the application as a whole. */
export function collectNestApps(
  layout: ProjectLayout,
  files: readonly ReadFile[],
  maxGuards: number,
): NestApps {
  const apps: NestApps = { prefixes: new Map(), guards: new Map(), processors: new Map() }
  for (const file of files) {
    const nest = file.facts?.nest
    if (!nest) continue
    const scope = layout.packageOf(file.path)
    if (nest.globalPrefix !== undefined) {
      const known = apps.prefixes.get(scope)
      apps.prefixes.set(
        scope,
        known === undefined || known === nest.globalPrefix ? nest.globalPrefix : null,
      )
    }
    const guards = apps.guards.get(scope) ?? []
    for (const guard of nest.globalGuards) {
      if (guards.length < maxGuards) guards.push({ ...guard, from: file.path })
    }
    apps.guards.set(scope, guards)
    const processors = apps.processors.get(scope) ?? new Map()
    for (const processor of nest.processors) {
      if (!processors.has(processor.queue))
        processors.set(processor.queue, { file: file.path, className: processor.className })
    }
    apps.processors.set(scope, processors)
  }
  return apps
}

/** The route's full path: its application's global prefix (when one is known) before its own. */
export function nestRoutePath(apps: NestApps, scope: string, route: RouteFact): string {
  if (!route.globalPrefix) return route.path
  const prefix = apps.prefixes.get(scope)
  return prefix ? joinNestPath([prefix, route.path]) : route.path
}

/** The guards and DTOs of one route, linked to its node. */
export function linkNestRoute(
  context: Context,
  apps: NestApps,
  file: ReadFile,
  route: RouteFact,
  routeKey: string,
) {
  const scope = context.layout.packageOf(file.path)
  const guards = [
    ...(route.guards ?? []).map((ref) => ({ ...ref, from: file.path })),
    ...(route.globalPrefix ? (apps.guards.get(scope) ?? []) : []),
  ]
  for (const ref of guards) {
    const target = resolveRef(context, ref.from, ref)
    const guard = target && codeKey(context, target.file, target.name)
    if (!guard) continue
    context.builder.setKind(guard, 'guard')
    context.builder.edge(guard, routeKey, 'guards', 'extracted')
    context.counts.guards += 1
  }
  for (const ref of route.inputs ?? []) {
    const target = resolveRef(context, file.path, ref)
    if (!target || !context.files.get(target.file)?.facts?.validators.includes(target.name)) {
      continue
    }
    const validator = codeKey(context, target.file, target.name)
    if (!validator) continue
    context.builder.setKind(validator, 'validator')
    context.builder.edge(validator, routeKey, 'validates', 'extracted')
    context.counts.validates += 1
  }
}

/** A file's DTO enums and queues. */
export function linkNestCode(context: Context, apps: NestApps, file: ReadFile) {
  const nest = file.facts?.nest
  if (!nest) return
  for (const { from, target } of nest.enumRefs) {
    const dto = codeKey(context, file.path, from)
    const resolved = resolveRef(context, file.path, target)
    const enumKey = resolved && codeKey(context, resolved.file, resolved.name)
    if (dto && enumKey) context.builder.edge(dto, enumKey, 'references', 'extracted')
  }
  for (const processor of nest.processors) {
    const key = codeKey(context, file.path, processor.className)
    const node = key === undefined ? undefined : context.builder.get(key)
    if (node && node.entry === undefined) node.entry = 'job'
  }
  const processors = apps.processors.get(context.layout.packageOf(file.path))
  for (const usage of file.facts?.usages ?? []) {
    if (usage.kind !== 'enqueue') continue
    const processor = processors?.get(usage.queue)
    const job = processor && codeKey(context, processor.file, processor.className)
    if (!job) continue
    const node = context.builder.get(job)
    if (node && node.entry === undefined) node.entry = 'job'
    const from = codeKey(context, file.path, usage.from) ?? context.builder.file(file.path)
    context.builder.edge(from, job, 'dispatches', 'extracted')
    context.counts.dispatches += 1
  }
}

function parentFolder(folder: string): string {
  const index = folder.lastIndexOf('/')
  return index === -1 ? '' : folder.slice(0, index)
}

/**
 * Each NestJS application's domains: the folders of its `@Module` classes, deepest first. A
 * module written in a `src/` folder stands for the folder above it (`apps/api/src/app.module.ts`
 * of a Nest CLI monorepo is the `apps/api` domain), and the application's own folder (its root
 * module, `src/app.module.ts`) is no domain: it only assembles the others.
 */
export function nestDomains(
  layout: ProjectLayout,
  files: readonly ReadFile[],
): Map<string, string[]> {
  const domains = new Map<string, Set<string>>()
  for (const file of files) {
    if (!file.facts?.nest?.modules.length) continue
    const app = layout.appOf(file.path)
    if (app === undefined) continue
    let folder = parentFolder(file.path)
    if (folder === 'src' || folder.endsWith('/src')) folder = parentFolder(folder)
    if (folder === app || (app !== '' && !folder.startsWith(`${app}/`))) continue
    const set = domains.get(app) ?? new Set()
    set.add(folder)
    domains.set(app, set)
  }
  const sorted = new Map<string, string[]>()
  for (const [app, set] of domains) {
    sorted.set(
      app,
      [...set].sort((a, b) => b.length - a.length || (a < b ? -1 : 1)),
    )
  }
  return sorted
}
