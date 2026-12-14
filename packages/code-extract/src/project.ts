import { type ImportAlias, importAliasesFrom } from '@coreloom-uml/codemap'
import { compare } from './compare.ts'
import { type Framework, frameworksOf } from './frameworks.ts'
import { field, isRecord, parseJsonc } from './jsonc.ts'
import { EXTRACT_LIMITS, type ExtractLimits } from './limits.ts'
import type { RepositoryFile } from './repository.ts'

/**
 * How a repository is laid out, from its manifests only (read as data, never run): its packages
 * (every folder holding a `package.json`), its applications, its import aliases (tsconfig
 * `paths`, following `extends` only to files read inside the root, and package.json `imports`)
 * and the packages it declares. It answers which file an import names, and which package a file
 * belongs to.
 */
export type ProjectLayout = {
  /** Folders holding a `package.json`, `''` for the root. */
  packages: string[]
  /**
   * The applications: every package below the root; else the root (`''`) when it holds a
   * `package.json`; else none.
   */
  apps: string[]
  /** A package's `name` in its manifest, else its folder's last segment (`.` at the root). */
  packageName(folder: string): string
  aliases: ImportAlias[]
  dependencies: string[]
  /** The folder of the package `path` belongs to (`''` at the root): a route's or table's scope. */
  packageOf(path: string): string
  /** The application `path` belongs to, or undefined (a root script of a monorepo). */
  appOf(path: string): string | undefined
  /**
   * The frameworks the package `path` belongs to declares (`frameworks.ts`): the readers its
   * files get beyond the generic level. Empty for a package that declares none.
   */
  frameworksOf(path: string): ReadonlySet<Framework>
  /** The file of the repository an import names, or undefined for a package or a miss. */
  resolve(importer: string, specifier: string): string | undefined
}

export function dirname(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '' : path.slice(0, index)
}

/** `folder` joined with a relative path; null when it leaves the root or is absolute. */
export function joinPath(folder: string, relative: string): string | null {
  if (relative.startsWith('/') || relative.includes('\\') || /^[A-Za-z]:/.test(relative)) {
    return null
  }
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

/** The relative path from folder `from` to folder `to`, both inside the root. */
function relativeFolder(from: string, to: string): string {
  const a = from === '' ? [] : from.split('/')
  const b = to === '' ? [] : to.split('/')
  let common = 0
  while (common < a.length && common < b.length && a[common] === b[common]) common += 1
  const up = a.slice(common).map(() => '..')
  const relative = [...up, ...b.slice(common)].join('/')
  return relative === '' ? '.' : relative
}

function within(path: string, folder: string): boolean {
  return folder === '' || path === folder || path.startsWith(`${folder}/`)
}

type TsconfigPaths = { paths: Record<string, unknown>; base: string }

/** npm's longest package name. */
const PACKAGE_NAME_LENGTH = 214

/** A package name npm accepts: lower case, optionally scoped (`@scope/name`). */
const PACKAGE_NAME = /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/

/** Whether a manifest's `name` is one npm accepts; else the map names it by its folder. */
export function isPackageName(name: string): boolean {
  return name.length <= PACKAGE_NAME_LENGTH && PACKAGE_NAME.test(name)
}

/**
 * One repository's `extends` resolution: every config resolved once (`cache`), the configs being
 * resolved (`visiting`, which breaks a cycle) and the hops left (`EXTRACT_LIMITS.extendsHops`
 * for the whole layout). Without the cache, `n` parents per config read `n^depth` configs.
 */
type ExtendsState = {
  configs: ReadonlyMap<string, unknown>
  cache: Map<string, TsconfigPaths | null>
  visiting: Set<string>
  hopsLeft: number
  limits: ExtractLimits
}

/**
 * The `paths` a tsconfig ends up with once its `extends` chain is merged (the nearest config
 * defining them wins), with the folder they are read from (`baseUrl`'s, else the folder of the
 * config that wrote them). `extends` is followed only to a relative path naming a file that was
 * read (inside the root), at most `extendsDepth` hops deep, `extendsParents` parents per
 * `extends` and `extendsHops` hops in all: a package name or an absolute path is never followed.
 */
function effectivePaths(path: string, state: ExtendsState, depth = 0): TsconfigPaths | null {
  const cached = state.cache.get(path)
  if (cached !== undefined) return cached
  const config = state.configs.get(path)
  if (config === undefined || depth > state.limits.extendsDepth || state.visiting.has(path)) {
    return null
  }
  state.visiting.add(path)
  const folder = dirname(path)
  const options = field(config, 'compilerOptions')
  const ownPaths = field(options, 'paths')
  const ownBaseUrl = field(options, 'baseUrl')
  const ownBase = typeof ownBaseUrl === 'string' ? joinPath(folder, ownBaseUrl) : null
  let inherited: TsconfigPaths | null = null
  const extended = field(config, 'extends')
  const parents = (
    typeof extended === 'string' ? [extended] : Array.isArray(extended) ? extended : []
  ).slice(0, state.limits.extendsParents)
  // With several, the later ones win (TypeScript 5's rule).
  for (const parent of parents) {
    if (typeof parent !== 'string' || !(parent.startsWith('./') || parent.startsWith('../'))) {
      continue
    }
    if (state.hopsLeft <= 0) break
    state.hopsLeft -= 1
    const target = joinPath(folder, parent)
    if (target === null) continue
    const file = state.configs.has(target)
      ? target
      : state.configs.has(`${target}.json`)
        ? `${target}.json`
        : null
    const found = file === null ? null : effectivePaths(file, state, depth + 1)
    if (found) inherited = found
  }
  state.visiting.delete(path)
  const result = isRecord(ownPaths)
    ? { paths: ownPaths, base: ownBase ?? folder }
    : inherited && ownBase !== null
      ? { ...inherited, base: ownBase }
      : inherited
  state.cache.set(path, result)
  return result
}

export function readLayout(
  files: readonly RepositoryFile[],
  limits: ExtractLimits = EXTRACT_LIMITS,
): ProjectLayout {
  const known = new Set(files.map((file) => file.path))
  const manifests: { folder: string; manifest: unknown }[] = []
  const configs = new Map<string, unknown>()
  for (const file of files) {
    const name = file.path.slice(file.path.lastIndexOf('/') + 1)
    if (name === 'package.json') {
      const manifest = parseJsonc(file.text)
      if (isRecord(manifest)) manifests.push({ folder: dirname(file.path), manifest })
    } else if (/^(?:tsconfig|jsconfig)(?:\.[\w.-]+)?\.json$/.test(name)) {
      const config = parseJsonc(file.text)
      if (isRecord(config)) configs.set(file.path, config)
    }
  }
  const tsconfigs: { folder: string; config: unknown }[] = []
  const state: ExtendsState = {
    configs,
    cache: new Map(),
    visiting: new Set(),
    hopsLeft: limits.extendsHops,
    limits,
  }
  for (const path of configs.keys()) {
    const name = path.slice(path.lastIndexOf('/') + 1)
    // The files TypeScript picks for a folder; the others count only when one extends them.
    if (name !== 'tsconfig.json' && name !== 'jsconfig.json') continue
    const effective = effectivePaths(path, state)
    if (!effective) continue
    const folder = dirname(path)
    tsconfigs.push({
      folder,
      config: {
        compilerOptions: {
          baseUrl: relativeFolder(folder, effective.base),
          paths: effective.paths,
        },
      },
    })
  }
  const { aliases, dependencies } = importAliasesFrom({ tsconfigs, packages: manifests })
  const packages = manifests.map((entry) => entry.folder).sort(compare)
  const nested = packages.filter((folder) => folder !== '')
  const apps = nested.length > 0 ? nested : packages.includes('') ? [''] : []
  // Longest first, so the nearest folder wins.
  const byDepth = (list: string[]) => [...list].sort((a, b) => b.length - a.length || compare(a, b))
  const packagesByDepth = byDepth(packages)
  const appsByDepth = byDepth(apps)
  const declared = new Map(manifests.map((entry) => [entry.folder, frameworksOf(entry.manifest)]))
  const none: ReadonlySet<Framework> = new Set()
  const packageOf = (path: string) => packagesByDepth.find((folder) => within(path, folder)) ?? ''
  // A package that declares none inherits its nearest ancestor's that declares one: the root
  // manifest of a workspace whose dependencies are hoisted, or an app around a nested manifest.
  // Found by walking up the folders (at most `folderDepth`), never by comparing every pair.
  const frameworks = new Map<string, ReadonlySet<Framework>>()
  for (const folder of packages) {
    let found = declared.get(folder) ?? none
    let parent = folder
    while (found.size === 0 && parent !== '') {
      const slash = parent.lastIndexOf('/')
      parent = slash === -1 ? '' : parent.slice(0, slash)
      found = declared.get(parent) ?? none
    }
    frameworks.set(folder, found)
  }

  return {
    packages,
    apps,
    packageName: (folder) => {
      const name = field(manifests.find((entry) => entry.folder === folder)?.manifest, 'name')
      if (typeof name === 'string' && isPackageName(name)) return name
      return folder === '' ? '.' : folder.slice(folder.lastIndexOf('/') + 1)
    },
    aliases,
    dependencies,
    packageOf,
    appOf: (path) => appsByDepth.find((folder) => within(path, folder)),
    frameworksOf: (path) => frameworks.get(packageOf(path)) ?? none,
    resolve: (importer, specifier) => {
      for (const candidate of targetsOf(importer, specifier, aliases)) {
        const file = existingFile(candidate, known)
        if (file !== undefined) return file
      }
      return undefined
    },
  }
}

/** The paths an import may stand for, before extensions are tried. */
function targetsOf(importer: string, specifier: string, aliases: readonly ImportAlias[]): string[] {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    const joined = joinPath(dirname(importer), specifier)
    return joined === null ? [] : [joined]
  }
  const nearest = new Map<string, ImportAlias>()
  for (const alias of aliases) {
    if (!within(importer, alias.scope)) continue
    const known = nearest.get(alias.pattern)
    if (!known || alias.scope.length > known.scope.length) nearest.set(alias.pattern, alias)
  }
  const targets: string[] = []
  for (const alias of nearest.values()) {
    const star = alias.pattern.indexOf('*')
    if (star === -1) {
      if (specifier === alias.pattern) targets.push(alias.target)
      continue
    }
    const head = alias.pattern.slice(0, star)
    const tail = alias.pattern.slice(star + 1)
    if (specifier.length < head.length + tail.length) continue
    if (!specifier.startsWith(head) || !specifier.endsWith(tail)) continue
    const captured = specifier.slice(head.length, specifier.length - tail.length)
    if (captured.split('/').some((segment) => segment === '..' || segment === '.')) continue
    targets.push(alias.target.replace('*', captured))
  }
  return targets
}

const SOURCE_FOR_OUTPUT: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.js', '.jsx'],
  '.mjs': ['.mts', '.mjs'],
  '.cjs': ['.cts', '.cjs'],
  '.jsx': ['.tsx', '.jsx'],
}

/** The file `path` names, extensions resolved the way TypeScript does (`.js` naming `.ts`). */
function existingFile(path: string, known: ReadonlySet<string>): string | undefined {
  if (known.has(path)) return path
  const extension = /\.[cm]?jsx?$/.exec(path)?.[0]
  if (extension) {
    const stem = path.slice(0, -extension.length)
    for (const candidate of SOURCE_FOR_OUTPUT[extension] ?? []) {
      if (known.has(`${stem}${candidate}`)) return `${stem}${candidate}`
    }
  }
  for (const suffix of ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '/index.ts', '/index.js']) {
    if (known.has(`${path}${suffix}`)) return `${path}${suffix}`
  }
  return undefined
}
