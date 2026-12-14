import { CODE_MAP_LIMITS, type CodeNode, isControlCharacter } from '@coreloom-uml/codemap'
import { contentHash } from './content-hash.ts'
import type { FileFacts, Span, SymbolRef } from './facts.ts'
import type { MapBuilder } from './merge.ts'
import type { ProjectLayout } from './project.ts'
import type { Declaration, FileSymbols } from './symbols.ts'

/**
 * What every linker shares (`link.ts` and the framework linkers beside it): the map being built,
 * the layout, every file read, and the helpers that turn a reference written in one file into
 * the node it names.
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

export type Context = {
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
export function late(context: Context, step: number): boolean {
  return step % STEPS_PER_CLOCK_CHECK === 0 && Date.now() > context.deadline
}

/** Re-exports followed from one reference (`export { A } from`, `export * from`, barrels). */
const REEXPORT_HOPS = 4
/** `export * from` lines of one file tried for a name. */
const STAR_EXPORTS_TRIED = 32

/**
 * Each extraction's resolved re-exports, `file\0name` → where the name is declared: a barrel is
 * walked once per name, however many references go through it. `steps` counts the walks, so the
 * clock is looked at every `STEPS_PER_CLOCK_CHECK` of them.
 */
const resolvedExports = new WeakMap<
  Context,
  { cache: Map<string, { file: string; name: string }>; steps: number }
>()

/**
 * The file and declaration a reference names, resolved from the file it is written in. A name
 * the target file does not declare is followed through what it re-exports (`export { A } from`,
 * an import it passes on, `export * from`: a barrel `index.ts`), at most `REEXPORT_HOPS` deep and
 * `STAR_EXPORTS_TRIED` star lines per file; past that the name stays in the file it was found in.
 */
export function resolveRef(context: Context, from: string, ref: SymbolRef) {
  if ('local' in ref) return { file: from, name: ref.local }
  return resolveExport(context, from, ref, REEXPORT_HOPS)
}

function resolveExport(
  context: Context,
  from: string,
  ref: { specifier: string; imported: string },
  hops: number,
): { file: string; name: string } | undefined {
  const file = context.layout.resolve(from, ref.specifier)
  if (file === undefined) return undefined
  const symbols = context.files.get(file)?.symbols
  const name =
    ref.imported === 'default'
      ? symbols?.defaultClass
      : ref.imported === '*'
        ? undefined
        : ref.imported
  if (name === undefined) return undefined
  const found = { file, name }
  if (!symbols || hops <= 0 || symbols.declarations.some((item) => item.name === name)) {
    return found
  }
  let state = resolvedExports.get(context)
  if (!state) {
    state = { cache: new Map(), steps: 0 }
    resolvedExports.set(context, state)
  }
  const { cache } = state
  const id = `${file}\u0000${name}`
  const known = cache.get(id)
  if (known) return known
  // Past the deadline, a name stays where it was found (and is not remembered).
  state.steps += 1
  if (late(context, state.steps)) return found
  // Set before the walk: a cycle of re-exports ends here.
  cache.set(id, found)
  const next = symbols.reexports.get(name) ?? symbols.imports.get(name)
  let result = found
  if (next) result = resolveExport(context, file, next, hops - 1) ?? found
  else {
    for (const specifier of symbols.starExports.slice(0, STAR_EXPORTS_TRIED)) {
      const target = resolveExport(context, file, { specifier, imported: name }, hops - 1)
      if (target && declarationOf(context, target.file, target.name)) {
        result = target
        break
      }
    }
  }
  cache.set(id, result)
  return result
}

export function declarationOf(
  context: Context,
  file: string,
  name: string,
): Declaration | undefined {
  return context.files.get(file)?.symbols?.declarations.find((item) => item.name === name)
}

/** The node of a declaration of `file`, or of the file itself when `name` is undefined. */
export function codeKey(
  context: Context,
  file: string,
  name: string | undefined,
): string | undefined {
  if (name === undefined) return context.builder.file(file)
  const declaration = declarationOf(context, file, name)
  return declaration ? context.builder.symbol(file, declaration) : undefined
}

export function spanHash(
  context: Context,
  path: string,
  span: Span | undefined,
): string | undefined {
  const text = context.files.get(path)?.text
  if (text === undefined || span === undefined) return undefined
  return contentHash(text.slice(span.start, span.end), context.hashMinBytes)
}

export function withHash(node: CodeNode, hash: string | undefined): CodeNode {
  return hash === undefined ? node : { ...node, contentHash: hash }
}

/** Whether `text` holds a character a map refuses (`isControlCharacter` of codemap). */
function hasControlCharacter(text: string): boolean {
  for (const char of text) if (isControlCharacter(char)) return true
  return false
}

export function isRoutePath(path: string): boolean {
  return (
    path.startsWith('/') &&
    path.length <= CODE_MAP_LIMITS.routePath &&
    !/\s/.test(path) &&
    !hasControlCharacter(path)
  )
}

export function isSqlName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= CODE_MAP_LIMITS.name &&
    !/[\s.]/.test(name) &&
    !hasControlCharacter(name)
  )
}
