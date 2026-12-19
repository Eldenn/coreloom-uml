import {
  appKey,
  type CodeNode,
  cleanName,
  columnKey,
  domainKey,
  externalKey,
  routeKey,
  tableKey,
} from '@coreloom-uml/codemap'
import { lucidTableName } from './adonis/models.ts'
import { contentHash } from './content-hash.ts'
import type { ColumnFact, Span, SymbolRef, TableOperation } from './facts.ts'
import { EXTRACT_LIMITS } from './limits.ts'
import {
  type Context,
  codeKey,
  declarationOf,
  emptyOrmTables,
  isRoutePath,
  isSqlName,
  isValidator,
  type LinkCounts,
  late,
  type ReadFile,
  resolveRef,
  spanHash,
  withHash,
} from './link-context.ts'
import { linkDataAccess } from './link-data.ts'
import { linkEntities, linkPrisma } from './link-orm.ts'
import type { MapBuilder } from './merge.ts'
import {
  collectNestApps,
  linkNestCode,
  linkNestRoute,
  type NestApps,
  nestDomains,
  nestRoutePath,
} from './nest/link.ts'
import type { ProjectLayout } from './project.ts'
import type { Declaration } from './symbols.ts'

export type { LinkCounts, ReadFile } from './link-context.ts'

/**
 * Links what the readers found file by file into the map: an import specifier becomes the file
 * it names (`ProjectLayout.resolve`), a class name the node of that class, and each fact the
 * nodes and edges of format version 2 (`route` + `serves`, `table`/`column`, `references` from a
 * model, `validator` + `validates`, `guard` + `guards`, `dispatches`, `external` + `calls`,
 * `reads` / `writes` to a table), then the applications and domains that hold the files, then
 * every content hash.
 */

function linkRoutes(
  context: Context,
  file: ReadFile,
  middleware: ReadonlyMap<string, Map<string, SymbolRef & { from: string }>>,
  nest: NestApps,
) {
  const scope = context.layout.packageOf(file.path)
  const named = middleware.get(context.layout.appOf(file.path) ?? '') ?? new Map()
  for (const route of file.facts?.routes ?? []) {
    const path = nestRoutePath(context.layout, nest, file, route)
    if (path === undefined || !isRoutePath(path)) continue
    const key = routeKey(route.method, path, scope)
    if (!context.builder.get(key)) context.counts.routes += 1
    context.builder.add(
      withHash(
        {
          key,
          name: cleanName(`${route.method} ${path}`),
          kind: 'route',
          path: file.path,
          line: route.line,
          route: { method: route.method, path },
        },
        spanHash(context, file.path, route),
      ),
    )
    let handler: string | undefined
    if (route.handler) {
      const target = resolveRef(context, file.path, route.handler.controller)
      handler = target && codeKey(context, target.file, `${target.name}.${route.handler.method}`)
      if (handler) context.builder.edge(handler, key, 'serves', 'extracted')
    }
    linkNestRoute(context, nest, file, route, key, handler)
    for (const name of route.middleware) {
      const ref = named.get(name)
      const target = ref && resolveRef(context, ref.from, ref)
      const guard = target && codeKey(context, target.file, target.name)
      if (!guard) continue
      context.builder.setKind(guard, 'guard')
      context.builder.edge(guard, key, 'guards', 'extracted')
      context.counts.guards += 1
    }
  }
}

type TableState = {
  file: string
  span: Span | undefined
  columns: Map<string, ColumnFact & { file: string }>
}

function applyOperation(tables: Map<string, TableState>, file: string, operation: TableOperation) {
  if (operation.kind === 'drop') {
    tables.delete(operation.table)
    return
  }
  if (operation.kind === 'rename') {
    const table = tables.get(operation.from)
    if (table) {
      tables.delete(operation.from)
      tables.set(operation.to, table)
    }
    return
  }
  const span = { line: operation.line, start: operation.start, end: operation.end }
  let table = tables.get(operation.table)
  if (operation.kind === 'create' || !table) {
    table = { file, span, columns: new Map() }
    tables.set(operation.table, table)
  }
  for (const column of operation.columns) table.columns.set(column.name, { ...column, file })
  if (operation.kind !== 'alter') return
  for (const name of operation.dropped) table.columns.delete(name)
  for (const [from, to] of operation.renamed) {
    const column = table.columns.get(from)
    if (!column) continue
    table.columns.delete(from)
    table.columns.set(to, { ...column, name: to })
  }
  for (const [name, nullable] of operation.nullable) {
    const column = table.columns.get(name)
    if (column) column.nullable = nullable
  }
}

/** Every package's tables once its migrations ran in order (their file names start with a time). */
function linkTables(context: Context, files: readonly ReadFile[]) {
  const byScope = new Map<string, Map<string, TableState>>()
  for (const file of files) {
    if (!file.facts?.migration) continue
    const scope = context.layout.packageOf(file.path)
    const tables = byScope.get(scope) ?? new Map<string, TableState>()
    byScope.set(scope, tables)
    for (const operation of file.facts.migration) applyOperation(tables, file.path, operation)
  }
  for (const [scope, tables] of byScope) {
    for (const [name, table] of tables) {
      if (!isSqlName(name)) continue
      const key = tableKey(name, scope)
      context.builder.add(
        withHash(
          {
            key,
            name,
            kind: 'table',
            path: table.file,
            ...(table.span ? { line: table.span.line } : {}),
          },
          spanHash(context, table.file, table.span),
        ),
      )
      context.counts.tables += 1
      for (const column of table.columns.values()) {
        if (!isSqlName(column.name)) continue
        const details: CodeNode['column'] = {}
        if (column.type !== undefined) details.type = cleanName(column.type)
        if (column.nullable !== undefined) details.nullable = column.nullable
        const columnNodeKey = columnKey(name, column.name, scope)
        context.builder.add(
          withHash(
            {
              key: columnNodeKey,
              name: column.name,
              kind: 'column',
              path: column.file,
              line: column.line,
              column: details,
            },
            spanHash(context, column.file, column),
          ),
        )
        context.builder.edge(key, columnNodeKey, 'contains', 'extracted')
        context.counts.columns += 1
      }
    }
  }
}

function linkModels(context: Context, file: ReadFile) {
  const scope = context.layout.packageOf(file.path)
  for (const model of file.facts?.models ?? []) {
    const modelKey = codeKey(context, file.path, model.className)
    if (!modelKey) continue
    context.counts.models += 1
    const table = model.table ?? lucidTableName(model.className)
    if (table !== undefined && isSqlName(table)) {
      const key = tableKey(table, scope)
      if (!context.builder.get(key)) context.builder.add({ key, name: table, kind: 'table' })
      context.builder.edge(modelKey, key, 'references', 'extracted')
      context.tables.lucid.set(`${file.path}\u0000${model.className}`, key)
    }
    for (const relation of model.relations) {
      const target = resolveRef(context, file.path, relation.target)
      const related = target && codeKey(context, target.file, target.name)
      if (!related) continue
      context.builder.edge(modelKey, related, 'references', 'extracted')
      context.counts.relations += 1
    }
  }
}

const JOB_FILE = /_job\.[cm]?[jt]s$/

function linkCode(context: Context, file: ReadFile) {
  for (const name of file.facts?.validators ?? []) {
    const key = codeKey(context, file.path, name)
    if (!key) continue
    context.builder.setKind(key, 'validator')
    context.counts.validators += 1
  }
  for (const usage of file.facts?.usages ?? []) {
    const fromDeclaration =
      usage.from === undefined ? undefined : declarationOf(context, file.path, usage.from)
    const from = fromDeclaration
      ? context.builder.symbol(file.path, fromDeclaration)
      : context.builder.file(file.path)
    if (usage.kind === 'call') {
      const key = externalKey(cleanName(usage.external))
      if (!context.builder.get(key)) context.counts.externals += 1
      context.builder.add({ key, name: cleanName(usage.external), kind: 'external' })
      context.builder.edge(from, key, 'calls', 'extracted')
      continue
    }
    // Queues are linked by name, once every processor is known (`linkNestCode`).
    if (usage.kind === 'enqueue') continue
    const target = resolveRef(context, file.path, usage.target)
    if (!target) continue
    if (usage.kind === 'dispatch') {
      const declaration = declarationOf(context, target.file, target.name)
      if (!JOB_FILE.test(target.file) || declaration?.kind !== 'class') continue
      const job = context.builder.symbol(target.file, declaration)
      const node = context.builder.get(job)
      if (node && node.entry === undefined) node.entry = 'job'
      context.builder.edge(from, job, 'dispatches', 'extracted')
      context.counts.dispatches += 1
    } else {
      if (!isValidator(context, target.file, target.name)) continue
      if (!fromDeclaration || fromDeclaration.kind === 'variable') continue
      const validator = codeKey(context, target.file, target.name)
      if (!validator) continue
      context.builder.setKind(validator, 'validator')
      context.builder.edge(validator, from, 'validates', 'extracted')
      context.counts.validates += 1
    }
  }
}

/** A domain's node, held by its application, added once. */
function domainOf(context: Context, app: string, folder: string): string {
  const key = domainKey(folder)
  if (!context.builder.get(key)) {
    const name = folder.slice(folder.lastIndexOf('/') + 1)
    context.builder.add({ key, name: cleanName(name), kind: 'domain', path: folder })
    context.builder.edge(appKey(app), key, 'contains', 'extracted')
    context.counts.domains += 1
  }
  return key
}

/**
 * Applications hold their domains and the files in none; a domain its files. A domain is
 * `<app>/app/<name>/` (AdonisJS, and the generic level), or in a NestJS application the folder
 * of a `@Module` class (`nestDomains`), the deepest one holding the file.
 */
function linkContainers(context: Context, nestFolders: ReadonlyMap<string, string[]>) {
  const { builder, layout } = context
  for (const folder of layout.apps) {
    builder.add({
      key: appKey(folder),
      name: cleanName(layout.packageName(folder)),
      kind: 'app',
      ...(folder === '' ? {} : { path: folder }),
    })
    context.counts.apps += 1
  }
  const files = [...builder.allNodes()].filter(
    (node) => node.kind === 'file' && node.path !== undefined,
  )
  let step = 0
  for (const file of files) {
    step += 1
    if (late(context, step)) return
    const path = file.path as string
    const app = layout.appOf(path)
    if (app === undefined) continue
    let folder: string | undefined
    if (layout.frameworksOf(path).has('nestjs')) {
      folder = (nestFolders.get(app) ?? []).find((item) => path.startsWith(`${item}/`))
    } else {
      const inApp = app === '' ? path : path.slice(app.length + 1)
      const domainName = /^app\/([^/]+)\/./.exec(inApp)?.[1]
      if (domainName !== undefined) {
        folder = app === '' ? `app/${domainName}` : `${app}/app/${domainName}`
      }
    }
    if (folder === undefined) {
      builder.edge(appKey(app), file.key, 'contains', 'extracted')
      continue
    }
    builder.edge(domainOf(context, app, folder), file.key, 'contains', 'extracted')
  }
}

/** Files get the hash of their text; declarations the readers parsed, of their span. */
function hashCode(context: Context) {
  const indexes = new Map<string, DeclarationIndex>()
  const fileHashes = new Map<string, string | undefined>()
  let step = 0
  for (const node of context.builder.allNodes()) {
    step += 1
    if (late(context, step)) return
    if (node.contentHash !== undefined || node.path === undefined) continue
    const file = context.files.get(node.path)
    if (!file) continue
    if (node.kind === 'file') {
      const hash = contentHash(file.text, context.hashMinBytes)
      if (hash) node.contentHash = hash
      continue
    }
    if (!['class', 'function', 'method', 'variable', 'validator', 'guard'].includes(node.kind))
      continue
    const index = declarationIndex(indexes, file)
    const sameName = index.count.get(node.name) ?? 0
    const declaration =
      index.byLine.get(`${node.name}\u0000${node.line}`) ??
      (sameName === 1 ? index.first.get(node.name) : undefined)
    const hash = declaration
      ? contentHash(file.text.slice(declaration.start, declaration.end), context.hashMinBytes)
      : fileHash(fileHashes, file, context.hashMinBytes)
    if (hash) node.contentHash = hash
  }
}

/**
 * A file's declarations by their name in the map: the first on each line, the first of each
 * name, and how many hold it. Built once per file, so a node is matched in constant time even
 * when thousands of declarations share a name (`cleanName` cuts a long one).
 */
type DeclarationIndex = {
  byLine: Map<string, Declaration>
  first: Map<string, Declaration>
  count: Map<string, number>
}

function declarationIndex(
  indexes: Map<string, DeclarationIndex>,
  file: ReadFile,
): DeclarationIndex {
  const known = indexes.get(file.path)
  if (known) return known
  const index: DeclarationIndex = { byLine: new Map(), first: new Map(), count: new Map() }
  for (const item of file.symbols?.declarations ?? []) {
    const name = cleanName(item.name)
    const onLine = `${name}\u0000${item.line}`
    if (!index.byLine.has(onLine)) index.byLine.set(onLine, item)
    if (!index.first.has(name)) index.first.set(name, item)
    index.count.set(name, (index.count.get(name) ?? 0) + 1)
  }
  indexes.set(file.path, index)
  return index
}

/** A file's own hash, computed once however many of its nodes fall back on it. */
function fileHash(
  hashes: Map<string, string | undefined>,
  file: ReadFile,
  minBytes: number,
): string | undefined {
  if (!hashes.has(file.path)) hashes.set(file.path, contentHash(file.text, minBytes))
  return hashes.get(file.path)
}

export function emptyLinkCounts(): LinkCounts {
  return {
    routes: 0,
    tables: 0,
    columns: 0,
    models: 0,
    relations: 0,
    validators: 0,
    validates: 0,
    guards: 0,
    dispatches: 0,
    reads: 0,
    writes: 0,
    externals: 0,
    apps: 0,
    domains: 0,
  }
}

/**
 * Links every file's facts into the map, in path order, until `deadline`: the files left past it
 * are not linked (`unlinked`), and nodes not hashed by then carry no hash (unknown to a reader).
 */
export function linkFacts(
  builder: MapBuilder,
  layout: ProjectLayout,
  files: readonly ReadFile[],
  options: { hashMinBytes: number; deadline?: number },
): { counts: LinkCounts; unlinked: number } {
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY
  const context: Context = {
    builder,
    layout,
    files: new Map(files.map((file) => [file.path, file])),
    hashMinBytes: options.hashMinBytes,
    counts: emptyLinkCounts(),
    deadline,
    tables: emptyOrmTables(),
  }
  // Each application's named middleware (its `start/kernel.ts`), by name.
  const middleware = new Map<string, Map<string, SymbolRef & { from: string }>>()
  for (const file of files) {
    for (const fact of file.facts?.namedMiddleware ?? []) {
      const app = layout.appOf(file.path) ?? ''
      const named = middleware.get(app) ?? new Map()
      named.set(fact.name, { ...fact.target, from: file.path })
      middleware.set(app, named)
    }
  }
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const nest = collectNestApps(layout, sorted, EXTRACT_LIMITS.middlewarePerRoute)
  linkTables(context, sorted)
  linkPrisma(context, sorted)
  let unlinked = 0
  const linked = new Set<string>()
  for (const file of sorted) {
    if (Date.now() > deadline) {
      if (file.facts) unlinked += 1
      continue
    }
    linked.add(file.path)
    linkRoutes(context, file, middleware, nest)
    linkModels(context, file)
    linkEntities(context, file)
    linkCode(context, file)
    linkNestCode(context, nest, file)
  }
  // Once every model, entity and schema has its table: what the code reads and writes. A file
  // linked above that the clock stops here is counted as unlinked, never twice.
  const accesses = new Set<string>()
  for (const file of sorted) {
    if (!linked.has(file.path) || !file.facts?.dataAccess.length) continue
    if (Date.now() > deadline) {
      unlinked += 1
      continue
    }
    linkDataAccess(context, file, accesses)
  }
  linkContainers(context, nestDomains(layout, sorted))
  hashCode(context)
  return { counts: context.counts, unlinked }
}
