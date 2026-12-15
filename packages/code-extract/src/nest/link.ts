import { CODE_MAP_LIMITS } from '@coreloom-uml/codemap'
import type { RouteFact, SymbolRef } from '../facts.ts'
import {
  type Context,
  codeKey,
  isRoutePath,
  isValidator,
  type ReadFile,
  resolveRef,
} from '../link-context.ts'
import type { ProjectLayout } from '../project.ts'
import { joinNestPath } from './routes.ts'

/**
 * Links what the NestJS readers found: each route gets its application's global prefix and a
 * `guards` edge from every guard it goes through (its own, then the application's); every DTO a
 * handler takes `validates` that handler (the controller method, which `serves` the routes), as
 * a VineJS validator `validates` the AdonisJS method that applies it; a DTO `references` the enum
 * its `@IsEnum` names; a processor is a job (`entry: 'job'`), and a job added to its queue
 * `dispatches` it. The domains of a NestJS application are the folders of its `@Module` classes
 * (`nestDomains`).
 *
 * What a NestJS application says of itself (its global prefix, its global guards, its queues) is
 * kept per application root (`nestRoot`): the folder above its `src/`, else its package. A Nest
 * CLI monorepo holds several applications in one package (`apps/a/src`, `apps/b/src`), and one
 * application's `APP_GUARD` never guards another's routes.
 */

type GlobalGuard = SymbolRef & { from: string }

export type NestApps = {
  /** Application root → its global prefix; `null` when two files set different ones. */
  prefixes: Map<string, string | null>
  /** Application root → guards on every route (each written in `from`), each once. */
  guards: Map<string, GlobalGuard[]>
  /** Application root → queue name → the processor class of it. */
  processors: Map<string, Map<string, { file: string; className: string }>>
}

/**
 * The root of the NestJS application a file belongs to: its package's folder, and below it the
 * folders before the first `src` folder (`apps/a/src/x.ts` → `apps/a`, `src/x.ts` → the package).
 */
export function nestRoot(layout: ProjectLayout, path: string): string {
  const scope = layout.packageOf(path)
  const inside = scope === '' ? path : path.slice(scope.length + 1)
  const folders = inside.split('/').slice(0, -1)
  const src = folders.indexOf('src')
  if (src <= 0) return scope
  const below = folders.slice(0, src).join('/')
  return scope === '' ? below : `${scope}/${below}`
}

/** What every file of each NestJS application says of the application as a whole. */
export function collectNestApps(
  layout: ProjectLayout,
  files: readonly ReadFile[],
  maxGuards: number,
): NestApps {
  const apps: NestApps = { prefixes: new Map(), guards: new Map(), processors: new Map() }
  const guardIds = new Map<string, Set<string>>()
  for (const file of files) {
    const nest = file.facts?.nest
    if (!nest) continue
    const root = nestRoot(layout, file.path)
    if (nest.globalPrefix !== undefined) {
      const known = apps.prefixes.get(root)
      apps.prefixes.set(
        root,
        known === undefined || known === nest.globalPrefix ? nest.globalPrefix : null,
      )
    }
    const guards = apps.guards.get(root) ?? []
    const ids = guardIds.get(root) ?? new Set<string>()
    for (const guard of nest.globalGuards) {
      if (guards.length >= maxGuards) break
      const id = JSON.stringify(guard)
      if (ids.has(id)) continue
      ids.add(id)
      guards.push({ ...guard, from: file.path })
    }
    apps.guards.set(root, guards)
    guardIds.set(root, ids)
    const processors = apps.processors.get(root) ?? new Map()
    for (const processor of nest.processors) {
      if (!processors.has(processor.queue))
        processors.set(processor.queue, { file: file.path, className: processor.className })
    }
    apps.processors.set(root, processors)
  }
  return apps
}

/**
 * The route's full path: its application's global prefix (when one is known) before its own;
 * undefined when the two could not make a route path, measured before they are joined.
 */
export function nestRoutePath(
  layout: ProjectLayout,
  apps: NestApps,
  file: ReadFile,
  route: RouteFact,
): string | undefined {
  if (!route.nest) return route.path
  const prefix = apps.prefixes.get(nestRoot(layout, file.path))
  if (!prefix) return route.path
  // Both are bounded already; measured together before they are joined all the same.
  if (prefix.length + route.path.length + 1 > CODE_MAP_LIMITS.routePath) return undefined
  const path = joinNestPath([prefix, route.path])
  return isRoutePath(path) ? path : undefined
}

/** The guards of one route, linked to its node, and the DTOs its handler takes, to the handler. */
export function linkNestRoute(
  context: Context,
  apps: NestApps,
  file: ReadFile,
  route: RouteFact,
  routeKey: string,
  handlerKey: string | undefined,
) {
  if (!route.nest) return
  const guards = [
    ...(route.guards ?? []).map((ref) => ({ ...ref, from: file.path })),
    ...(apps.guards.get(nestRoot(context.layout, file.path)) ?? []),
  ]
  for (const ref of guards) {
    const target = resolveRef(context, ref.from, ref)
    const guard = target && codeKey(context, target.file, target.name)
    if (!guard) continue
    context.builder.setKind(guard, 'guard')
    context.builder.edge(guard, routeKey, 'guards', 'extracted')
    context.counts.guards += 1
  }
  if (handlerKey === undefined) return
  for (const ref of route.inputs ?? []) {
    const target = resolveRef(context, file.path, ref)
    if (!target || !isValidator(context, target.file, target.name)) continue
    const validator = codeKey(context, target.file, target.name)
    if (!validator) continue
    context.builder.setKind(validator, 'validator')
    context.builder.edge(validator, handlerKey, 'validates', 'extracted')
    context.counts.validates += 1
  }
}

/** A file's DTO enums and queues. */
export function linkNestCode(context: Context, apps: NestApps, file: ReadFile) {
  for (const { from, target } of file.facts?.enumRefs ?? []) {
    const dto = codeKey(context, file.path, from)
    const resolved = resolveRef(context, file.path, target)
    const enumKey = resolved && codeKey(context, resolved.file, resolved.name)
    if (dto && enumKey) context.builder.edge(dto, enumKey, 'references', 'extracted')
  }
  const nest = file.facts?.nest
  if (!nest) return
  for (const processor of nest.processors) {
    const key = codeKey(context, file.path, processor.className)
    const node = key === undefined ? undefined : context.builder.get(key)
    if (node && node.entry === undefined) node.entry = 'job'
  }
  const processors = apps.processors.get(nestRoot(context.layout, file.path))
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
