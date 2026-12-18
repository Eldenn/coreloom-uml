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
  /** `reads` and `writes` edges added (`link-data.ts`). */
  reads: number
  writes: number
  externals: number
  apps: number
  domains: number
}

/**
 * The tables an ORM maps, filled while linking models, entities and Prisma schemas, so that a
 * call naming one (`link-data.ts`) finds its table in constant time: a Lucid model's and a
 * TypeORM entity's by `file\0class`, a Prisma model's by its package and its client's accessor
 * (`prisma.user` for `model User`), and by the accessor alone across the repository.
 */
export type OrmTables = {
  lucid: Map<string, string>
  typeorm: Map<string, string>
  prisma: Map<string, Map<string, string>>
  prismaAnywhere: Map<string, Set<string>>
}

export function emptyOrmTables(): OrmTables {
  return { lucid: new Map(), typeorm: new Map(), prisma: new Map(), prismaAnywhere: new Map() }
}

export type Context = {
  builder: MapBuilder
  layout: ProjectLayout
  files: ReadonlyMap<string, ReadFile>
  hashMinBytes: number
  counts: LinkCounts
  /** Epoch milliseconds past which the loops stop (`linkFacts`). */
  deadline: number
  tables: OrmTables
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
 * Each extraction's resolution memos, so a barrel is walked once per name however many
 * references go through it: `exports` (`file\0name\0hops` → where the name is declared, as seen
 * with that many hops left) and `paths` (`importer\0specifier` → the file it names, `null` for
 * none). The hops are part of the key: a walk cut short at the end of a long chain is never
 * served to a reference that reaches the same barrel with more hops left, and since every step
 * spends a hop, a cycle of re-exports ends without a mark of its own, whatever order the files
 * are linked in. `steps` counts the walks, so the clock is looked at every
 * `STEPS_PER_CLOCK_CHECK` of them.
 */
type ResolutionState = {
  exports: Map<string, { file: string; name: string }>
  paths: Map<string, string | null>
  steps: number
}
const resolutions = new WeakMap<Context, ResolutionState>()

function stateOf(context: Context): ResolutionState {
  let state = resolutions.get(context)
  if (!state) {
    state = { exports: new Map(), paths: new Map(), steps: 0 }
    resolutions.set(context, state)
  }
  return state
}

/** `ProjectLayout.resolve`, remembered for the extraction. */
function resolvePath(context: Context, from: string, specifier: string): string | undefined {
  const { paths } = stateOf(context)
  const id = `${from}\u0000${specifier}`
  const known = paths.get(id)
  if (known !== undefined) return known ?? undefined
  const file = context.layout.resolve(from, specifier)
  paths.set(id, file ?? null)
  return file
}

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
  const file = resolvePath(context, from, ref.specifier)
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
  if (!symbols || hops <= 0 || symbols.declared.has(name)) return found
  const state = stateOf(context)
  const id = `${file}\u0000${name}\u0000${hops}`
  const known = state.exports.get(id)
  if (known) return known
  // Past the deadline, a name stays where it was found (and is not remembered).
  state.steps += 1
  if (late(context, state.steps)) return found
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
  state.exports.set(id, result)
  return result
}

export function declarationOf(
  context: Context,
  file: string,
  name: string,
): Declaration | undefined {
  return context.files.get(file)?.symbols?.declared.get(name)
}

/** Each file's validators as a set, built once per file (a route looks its inputs up in it). */
const validatorSets = new WeakMap<FileFacts, Set<string>>()

/** Whether `name` is a validator `file` declares (`vine.create`, a class-validator DTO). */
export function isValidator(context: Context, file: string, name: string): boolean {
  const facts = context.files.get(file)?.facts
  if (!facts) return false
  let set = validatorSets.get(facts)
  if (!set) {
    set = new Set(facts.validators)
    validatorSets.set(facts, set)
  }
  return set.has(name)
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
