import { compare, isRepoPath, within } from './code-map.ts'

/**
 * Import aliases (`@/lib/utils`, `#app/projects/models/project`) as a list of patterns resolved to
 * repository paths, in the shape tsconfig `compilerOptions.paths` and package.json `imports` boil
 * down to:
 *
 *   { scope: 'apps/web', pattern: '@/*', target: 'apps/web/src/*' }
 *   { scope: 'apps/api', pattern: '#config', target: 'apps/api/config/index.ts' }
 *
 * `scope` is the folder of the file that declares the alias (`''` at the repository root): an
 * alias holds for the files inside it, the nearest scope winning when two declare one pattern.
 * A pattern holds at most one `*`, and its target one too when it does.
 */
export type ImportAlias = { scope: string; pattern: string; target: string }

/**
 * What `importGraphify` needs to tell an alias from a package: the aliases, and the names of the
 * packages the repository's manifests declare (an import of one is never an alias).
 */
export type ImportAliases = {
  aliases: readonly ImportAlias[]
  dependencies?: readonly string[]
}

/**
 * Node's built-in modules (`node:` prefix optional): an import of one is never an alias, even
 * when a file of the repository has its name (`src/http.ts`). A static list keeps this pure.
 */
export const NODE_BUILTIN_MODULES = [
  'assert',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'constants',
  'crypto',
  'dgram',
  'diagnostics_channel',
  'dns',
  'domain',
  'events',
  'fs',
  'http',
  'http2',
  'https',
  'inspector',
  'module',
  'net',
  'os',
  'path',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'repl',
  'sea',
  'sqlite',
  'stream',
  'string_decoder',
  'sys',
  'test',
  'timers',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'v8',
  'vm',
  'wasi',
  'worker_threads',
  'zlib',
] as const

/** The fields of a package.json that declare packages. */
const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const

/** The parsed files `importAliasesFrom` reads, each with the folder it is in (`''` at the root). */
export type ImportAliasSources = {
  /** `tsconfig.json` or `jsconfig.json` files: `compilerOptions.baseUrl` and `paths`. */
  tsconfigs?: readonly { folder: string; config: unknown }[]
  /** `package.json` files: `imports` (Node's subpath imports, `#name`) and the declared packages. */
  packages?: readonly { folder: string; manifest: unknown }[]
}

/**
 * Turns already parsed tsconfig and package.json files into `ImportAliases`. Pure: it reads
 * nothing, follows no `extends` (the caller merges those) and keeps only targets inside the
 * repository; a package.json `imports` value naming a package is a dependency, not an alias.
 */
export function importAliasesFrom(sources: ImportAliasSources): {
  aliases: ImportAlias[]
  dependencies: string[]
} {
  const aliases: ImportAlias[] = []
  const dependencies = new Set<string>()
  for (const { folder, config } of sources.tsconfigs ?? []) {
    const options = field(config, 'compilerOptions')
    const paths = field(options, 'paths')
    if (!isRecord(paths)) continue
    const baseUrl = field(options, 'baseUrl')
    // Without `baseUrl`, `paths` are read from the tsconfig's own folder.
    const base = typeof baseUrl === 'string' ? joinPath(folder, baseUrl) : folder
    if (base === null) continue
    for (const [pattern, targets] of Object.entries(paths)) {
      const first = Array.isArray(targets) ? targets.find((item) => typeof item === 'string') : null
      if (typeof first === 'string') addAlias(aliases, folder, pattern, joinPath(base, first))
    }
  }
  for (const { folder, manifest } of sources.packages ?? []) {
    for (const key of DEPENDENCY_FIELDS) {
      const declared = field(manifest, key)
      if (isRecord(declared)) for (const name of Object.keys(declared)) dependencies.add(name)
    }
    const imports = field(manifest, 'imports')
    if (!isRecord(imports)) continue
    for (const [pattern, value] of Object.entries(imports)) {
      const target = localTarget(value)
      if (pattern.startsWith('#') && target)
        addAlias(aliases, folder, pattern, joinPath(folder, target))
    }
  }
  aliases.sort(
    (a, b) =>
      compare(a.scope, b.scope) || compare(a.pattern, b.pattern) || compare(a.target, b.target),
  )
  return { aliases, dependencies: [...dependencies].sort(compare) }
}

function addAlias(list: ImportAlias[], scope: string, pattern: string, target: string | null) {
  const stars = (text: string) => text.split('*').length - 1
  // `*` alone (`baseUrl` resolution of every bare name) would take packages for files.
  if (target === null || pattern === '' || pattern === '*') return
  if (stars(pattern) > 1 || stars(target) !== stars(pattern)) return
  if (!isRepoPath(target.replace('*', 'x'))) return
  list.push({ scope, pattern, target })
}

/** The first local (`./`) target of a package.json `imports` value, conditions in their order. */
function localTarget(value: unknown, depth = 0): string | null {
  if (typeof value === 'string') return value.startsWith('./') ? value : null
  if (depth > 4) return null
  const values = Array.isArray(value) ? value : isRecord(value) ? Object.values(value) : []
  for (const item of values) {
    const target = localTarget(item, depth + 1)
    if (target) return target
  }
  return null
}

/** `folder` joined with a relative path, `.` and `..` resolved; `null` when it leaves the repository. */
function joinPath(folder: string, relative: string): string | null {
  if (relative.startsWith('/') || relative.includes('\\')) return null
  const segments = folder === '' ? [] : folder.split('/')
  for (const segment of relative.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) return null
      segments.pop()
    } else segments.push(segment)
  }
  return segments.join('/')
}

function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A source file's extension, a declaration file's (`.d.ts`) included. */
const SOURCE_EXTENSION = /(?:\.d)?\.(?:[cm]?[jt]sx?|vue|svelte)$/

function stripExtension(path: string): string {
  return path.replace(SOURCE_EXTENSION, '')
}

/**
 * The id graphify gives an import it could not resolve (`ref_` and the specifier, lower-cased,
 * every run of other characters than letters, digits and `_` made one `_`), which is also that
 * node's label when no manifest names it. graphify keeps the whole specifier when an alias it read
 * pointed nowhere, and only the package root (`@scope/name`, else the first segment) otherwise.
 */
export function unresolvedImportLabels(specifier: string): string[] {
  const segments = specifier.split('/')
  const root = segments.slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
  return [...new Set([graphifyId(`ref_${root}`), graphifyId(`ref_${specifier}`)])]
}

function graphifyId(value: string): string {
  let text = value
  for (let previous = ''; previous !== text; ) {
    previous = text
    text = text.toLowerCase().normalize('NFKC')
  }
  return text
    .replace(/[^\p{L}\p{N}_]+/gu, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
}

/** The specifiers through `alias` that name `file`, or none when the alias cannot reach it. */
function specifiersFor(alias: ImportAlias, file: string): string[] {
  const base = stripExtension(file)
  const star = alias.pattern.indexOf('*')
  if (star === -1) {
    const target = stripExtension(alias.target)
    return base === target || base === `${target}/index` ? [alias.pattern] : []
  }
  const [targetHead = '', targetTail = ''] = alias.target.split('*')
  const tail = stripExtension(targetTail)
  if (!base.startsWith(targetHead) || !base.endsWith(tail)) return []
  const captured = base.slice(targetHead.length, base.length - tail.length)
  if (captured === '') return []
  const head = alias.pattern.slice(0, star)
  const end = alias.pattern.slice(star + 1)
  const forms = [captured]
  if (tail === '' && captured.endsWith('/index')) forms.push(captured.slice(0, -'/index'.length))
  return forms.map((form) => `${head}${form}${end}`)
}

/**
 * Whether graphify's label for `specifier` could just as well be a bare package's. graphify keeps
 * letters, digits and `_` only, so an alias prefix made of other characters vanishes (`@/http`,
 * `~/http` and `#http` all read `ref_http`, like the package `http`): such a specifier is
 * ambiguous when what is left is one segment. `#app/users/x` is not (`app/users/x` is no package
 * name one would import bare, and declared packages are refused apart).
 */
function couldBeBareName(specifier: string): boolean {
  const rest = specifier.replace(/^[^\p{L}\p{N}_]+/u, '')
  return !rest.includes('/')
}

/** The labels graphify gives the imports of packages and built-ins: never read as aliases. */
function packageLabels(dependencies: readonly string[]): Set<string> {
  const labels = new Set<string>()
  for (const name of [...NODE_BUILTIN_MODULES, ...NODE_BUILTIN_MODULES.map((n) => `node:${n}`)]) {
    for (const label of unresolvedImportLabels(name)) labels.add(label)
  }
  for (const name of dependencies) {
    for (const label of unresolvedImportLabels(name)) labels.add(label)
  }
  return labels
}

/**
 * For `importGraphify`: given the repository's files, answers which files an import graphify left
 * unresolved (`label`, from a file at `importer`) may stand for through the aliases that hold
 * there. One file: the import is that file. Several: it is one of them, and nobody can tell which.
 * None when the label may be a package's: a built-in, a declared dependency, or a specifier whose
 * alias prefix graphify erased (`couldBeBareName`).
 */
export function aliasResolver(
  { aliases, dependencies = [] }: ImportAliases,
  files: readonly string[],
): (importer: string, label: string) => string[] {
  const packages = packageLabels(dependencies)
  const byAlias = new Map<ImportAlias, Map<string, Set<string>>>()
  for (const alias of aliases) {
    const byLabel = new Map<string, Set<string>>()
    for (const file of files) {
      for (const specifier of specifiersFor(alias, file)) {
        if (couldBeBareName(specifier)) continue
        for (const label of unresolvedImportLabels(specifier)) {
          if (packages.has(label)) continue
          const set = byLabel.get(label) ?? new Set<string>()
          set.add(file)
          byLabel.set(label, set)
        }
      }
    }
    byAlias.set(alias, byLabel)
  }
  return (importer, label) => {
    const nearest = new Map<string, ImportAlias>()
    for (const alias of aliases) {
      if (!within(importer, alias.scope)) continue
      const known = nearest.get(alias.pattern)
      if (!known || alias.scope.length > known.scope.length) nearest.set(alias.pattern, alias)
    }
    const found = new Set<string>()
    for (const alias of nearest.values()) {
      for (const file of byAlias.get(alias)?.get(label) ?? []) found.add(file)
    }
    return [...found].sort(compare)
  }
}
