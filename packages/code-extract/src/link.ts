import {
  appKey,
  CODE_MAP_LIMITS,
  type CodeNode,
  cleanName,
  columnKey,
  domainKey,
  externalKey,
  isControlCharacter,
  routeKey,
  tableKey,
} from '@coreloom-uml/codemap'
import { lucidTableName } from './adonis/models.ts'
import { contentHash } from './content-hash.ts'
import type { ColumnFact, FileFacts, Span, SymbolRef, TableOperation } from './facts.ts'
import type { MapBuilder } from './merge.ts'
import type { ProjectLayout } from './project.ts'
import type { Declaration, FileSymbols } from './symbols.ts'

/**
 * Links what the readers found file by file into the map: an import specifier becomes the file
 * it names (`ProjectLayout.resolve`), a class name the node of that class, and each fact the
 * nodes and edges of format version 2 (`route` + `serves`, `table`/`column`, `references` from a
 * model, `validator` + `validates`, `guard` + `guards`, `dispatches`, `external` + `calls`), then
 * the applications and domains that hold the files, then every content hash.
 */

export type ReadFile = {
  path: string
  text: string
  /** Absent for a file that could not be parsed (it still gets its file hash). */
  symbols?: FileSymbols
  facts?: FileFacts
}

export type LinkCounts = {
  routes: number
  tables: number
  columns: number
  models: number
  relations: number
  validators: number
  validates: number
  guards: number
  dispatches: number
  externals: number
  apps: number
  domains: number
}

type Context = {
  builder: MapBuilder
  layout: ProjectLayout
  files: ReadonlyMap<string, ReadFile>
  hashMinBytes: number
  counts: LinkCounts
  /** Epoch milliseconds past which the loops stop (`linkFacts`). */
  deadline: number
}

/** Loop steps between two looks at the clock in the containers and hashes. */
const STEPS_PER_CLOCK_CHECK = 1024

/** Whether `step` is one to look at the clock on, and the deadline is past. */
function late(context: Context, step: number): boolean {
  return step % STEPS_PER_CLOCK_CHECK === 0 && Date.now() > context.deadline
}

/** The file and class a reference names, resolved from the file it is written in. */
function resolveRef(context: Context, from: string, ref: SymbolRef) {
  if ('local' in ref) return { file: from, name: ref.local }
  const file = context.layout.resolve(from, ref.specifier)
  if (file === undefined) return undefined
  const symbols = context.files.get(file)?.symbols
  const name =
    ref.imported === 'default'
      ? symbols?.defaultClass
      : ref.imported === '*'
        ? undefined
        : ref.imported
  return name === undefined ? undefined : { file, name }
}

function declarationOf(context: Context, file: string, name: string): Declaration | undefined {
  return context.files.get(file)?.symbols?.declarations.find((item) => item.name === name)
}

/** The node of a declaration of `file`, or of the file itself when `name` is undefined. */
function codeKey(context: Context, file: string, name: string | undefined): string | undefined {
  if (name === undefined) return context.builder.file(file)
  const declaration = declarationOf(context, file, name)
  return declaration ? context.builder.symbol(file, declaration) : undefined
}

function spanHash(context: Context, path: string, span: Span | undefined): string | undefined {
  const text = context.files.get(path)?.text
  if (text === undefined || span === undefined) return undefined
  return contentHash(text.slice(span.start, span.end), context.hashMinBytes)
}

function withHash(node: CodeNode, hash: string | undefined): CodeNode {
  return hash === undefined ? node : { ...node, contentHash: hash }
}

/** Whether `text` holds a character a map refuses (`isControlCharacter` of codemap). */
function hasControlCharacter(text: string): boolean {
  for (const char of text) if (isControlCharacter(char)) return true
  return false
}

function isRoutePath(path: string): boolean {
  return (
    path.startsWith('/') &&
    path.length <= CODE_MAP_LIMITS.routePath &&
    !/\s/.test(path) &&
    !hasControlCharacter(path)
  )
}

function isSqlName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= CODE_MAP_LIMITS.name &&
    !/[\s.]/.test(name) &&
    !hasControlCharacter(name)
  )
}

function linkRoutes(
  context: Context,
  file: ReadFile,
  middleware: ReadonlyMap<string, Map<string, SymbolRef & { from: string }>>,
) {
  const scope = context.layout.packageOf(file.path)
  const named = middleware.get(context.layout.appOf(file.path) ?? '') ?? new Map()
  for (const route of file.facts?.routes ?? []) {
    if (!isRoutePath(route.path)) continue
    const key = routeKey(route.method, route.path, scope)
    if (!context.builder.get(key)) context.counts.routes += 1
    context.builder.add(
      withHash(
        {
          key,
          name: cleanName(`${route.method} ${route.path}`),
          kind: 'route',
          path: file.path,
          line: route.line,
          route: { method: route.method, path: route.path },
        },
        spanHash(context, file.path, route),
      ),
    )
    if (route.handler) {
      const target = resolveRef(context, file.path, route.handler.controller)
      const handler =
        target && codeKey(context, target.file, `${target.name}.${route.handler.method}`)
      if (handler) context.builder.edge(handler, key, 'serves', 'extracted')
    }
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
      const targetFile = context.files.get(target.file)
      if (!targetFile?.facts?.validators.includes(target.name)) continue
      if (!fromDeclaration || fromDeclaration.kind === 'variable') continue
      const validator = codeKey(context, target.file, target.name)
      if (!validator) continue
      context.builder.setKind(validator, 'validator')
      context.builder.edge(validator, from, 'validates', 'extracted')
      context.counts.validates += 1
    }
  }
}

/** Applications hold their domains and the files in none; a domain (`<app>/app/<name>/`) its files. */
function linkContainers(context: Context) {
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
    const inApp = app === '' ? path : path.slice(app.length + 1)
    const match = /^app\/([^/]+)\/./.exec(inApp)
    const domainName = match?.[1]
    if (domainName === undefined) {
      builder.edge(appKey(app), file.key, 'contains', 'extracted')
      continue
    }
    const folder = app === '' ? `app/${domainName}` : `${app}/app/${domainName}`
    const key = domainKey(folder)
    if (!builder.get(key)) {
      builder.add({ key, name: cleanName(domainName), kind: 'domain', path: folder })
      builder.edge(appKey(app), key, 'contains', 'extracted')
      context.counts.domains += 1
    }
    builder.edge(key, file.key, 'contains', 'extracted')
  }
}

/** Files get the hash of their text; declarations the readers parsed, of their span. */
function hashCode(context: Context) {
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
    const candidates =
      file.symbols?.declarations.filter((item) => cleanName(item.name) === node.name) ?? []
    const declaration =
      candidates.find((item) => item.line === node.line) ??
      (candidates.length === 1 ? candidates[0] : undefined)
    const hash = declaration
      ? contentHash(file.text.slice(declaration.start, declaration.end), context.hashMinBytes)
      : contentHash(file.text, context.hashMinBytes)
    if (hash) node.contentHash = hash
  }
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
  linkTables(context, sorted)
  let unlinked = 0
  for (const file of sorted) {
    if (Date.now() > deadline) {
      if (file.facts) unlinked += 1
      continue
    }
    linkRoutes(context, file, middleware)
    linkModels(context, file)
    linkCode(context, file)
  }
  linkContainers(context)
  hashCode(context)
  return { counts: context.counts, unlinked }
}
