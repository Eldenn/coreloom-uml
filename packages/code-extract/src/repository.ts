import { constants } from 'node:fs'
import { open, opendir, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import {
  CODE_MAP_LIMITS,
  DEFAULT_EXCLUDE,
  isExcludedPath,
  isRepoPath,
  type PathFilter,
} from '@coreloom-uml/codemap'
import { EXTRACT_LIMITS, type ExtractLimits } from './limits.ts'
import { sourceLanguage } from './parse.ts'
import { isPrismaSchema } from './prisma/schema.ts'

/**
 * Reads, from a folder on disk, the files the extractor needs: sources and the manifests that
 * say how they are laid out (`package.json`, `tsconfig*.json`, `jsconfig.json`). It never follows
 * a symbolic link (a link, to a file or a folder, is skipped and counted), never opens anything
 * but a regular file whose real path is the one it walked to, and stops at every bound of
 * `EXTRACT_LIMITS`: nothing outside the root is read, whatever the repository holds.
 */

export type RepositoryFile = {
  /** Relative to the root, `/` separators. */
  path: string
  text: string
}

export type SkipCounts = {
  /** Larger than `fileBytes`. */
  tooLarge: number
  /** Symbolic links (to files or folders), never followed. */
  links: number
  /** Past `files`, `totalBytes` or `totalMs`. */
  overLimit: number
  /** Folders deeper than `folderDepth`. */
  tooDeep: number
  /** Gone, unreadable, not UTF-8 text, or not where it was walked to. */
  unreadable: number
}

export type Repository = { files: RepositoryFile[]; skipped: SkipCounts; bytes: number }

export function emptySkipCounts(): SkipCounts {
  return { tooLarge: 0, links: 0, overLimit: 0, tooDeep: 0, unreadable: 0 }
}

const MANIFEST = /^(?:package\.json|jsconfig\.json|tsconfig(?:\.[\w.-]+)?\.json)$/

/** Whether the extractor reads this file: a source the parser reads, a Prisma schema, or a manifest. */
export function isWanted(path: string, filter: PathFilter = {}): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1)
  if (MANIFEST.test(name)) return true
  return (sourceLanguage(path) !== null || isPrismaSchema(path)) && !isExcludedPath(path, filter)
}

/** Folders never walked, whatever `include` says: what no repository author wrote. */
const ALWAYS_SKIPPED = ['**/node_modules/', '**/.git/', '**/graphify-out/'] as const

/**
 * Whether a folder is walked: not one of `ALWAYS_SKIPPED`, nor one the filter's folder patterns
 * leave out whole (tests, generated and vendored folders by default), manifests included: a
 * `package.json` under `dist/` or `fixtures/` describes no package of the repository.
 */
function walkedFolder(path: string, filter: PathFilter): boolean {
  const probe = `${path}/.probe`
  if (isExcludedPath(probe, { exclude: ALWAYS_SKIPPED })) return false
  const exclude = (filter.exclude ?? DEFAULT_EXCLUDE).filter((pattern) => pattern.endsWith('/'))
  return !isExcludedPath(probe, { exclude, include: filter.include ?? [] })
}

/**
 * Whether a map can hold `path` (`isRepoPath`, at most `CODE_MAP_LIMITS.path`): a name with a
 * control or format character, a backslash, or too long would make `parseCodeMap` refuse the
 * whole map. A manifest also needs its folder to fit a key's scope (`CODE_MAP_LIMITS.scope`).
 */
function fitsMap(path: string, folder: string, name: string): boolean {
  if (path.length > CODE_MAP_LIMITS.path || !isRepoPath(path)) return false
  return name !== 'package.json' || folder.length <= CODE_MAP_LIMITS.scope
}

export async function readRepository(
  root: string,
  options: { filter?: PathFilter; limits?: ExtractLimits; deadline?: number } = {},
): Promise<Repository> {
  const limits = options.limits ?? EXTRACT_LIMITS
  const filter = options.filter ?? {}
  const deadline = options.deadline ?? Date.now() + limits.totalMs
  const rootReal = await realpath(root)
  const skipped = emptySkipCounts()
  const files: RepositoryFile[] = []
  let listed = 0
  let bytes = 0
  const folders: { relative: string; depth: number }[] = [{ relative: '', depth: 0 }]
  while (folders.length > 0) {
    const { relative, depth } = folders.pop() as { relative: string; depth: number }
    let handle: Awaited<ReturnType<typeof opendir>>
    try {
      handle = await opendir(relative === '' ? rootReal : join(rootReal, relative))
    } catch {
      skipped.unreadable += 1
      continue
    }
    const entries: { name: string; kind: 'file' | 'folder' | 'link' | 'other' }[] = []
    for await (const entry of handle) {
      const kind = entry.isSymbolicLink()
        ? 'link'
        : entry.isDirectory()
          ? 'folder'
          : entry.isFile()
            ? 'file'
            : 'other'
      entries.push({ name: entry.name, kind })
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`
      if (entry.kind === 'link') {
        skipped.links += 1
        continue
      }
      if (
        (entry.kind === 'folder' || entry.kind === 'file') &&
        !fitsMap(path, relative, entry.name)
      ) {
        skipped.unreadable += 1
        continue
      }
      if (entry.kind === 'folder') {
        if (!walkedFolder(path, filter)) continue
        if (depth + 1 > limits.folderDepth) skipped.tooDeep += 1
        else folders.push({ relative: path, depth: depth + 1 })
        continue
      }
      if (entry.kind !== 'file' || !isWanted(path, filter)) continue
      listed += 1
      if (listed > limits.files || bytes >= limits.totalBytes || Date.now() > deadline) {
        skipped.overLimit += 1
        continue
      }
      const read = await readInside(rootReal, path, limits.fileBytes)
      if (read === 'too-large') skipped.tooLarge += 1
      else if (read === null) skipped.unreadable += 1
      else if (bytes + read.byteLength > limits.totalBytes) skipped.overLimit += 1
      else {
        const text = decodeText(read)
        if (text === null) skipped.unreadable += 1
        else {
          bytes += read.byteLength
          files.push({ path, text })
        }
      }
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { files, skipped, bytes }
}

/**
 * The bytes of `path` under `rootReal`: opened without following a final link, and only when
 * it is a regular file of at most `maxBytes` whose real path is the one walked to (so no folder
 * on the way was swapped for a link meanwhile).
 */
async function readInside(
  rootReal: string,
  path: string,
  maxBytes: number,
): Promise<Buffer | 'too-large' | null> {
  const absolute = join(rootReal, ...path.split('/'))
  let file: Awaited<ReturnType<typeof open>> | undefined
  try {
    file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const stats = await file.stat()
    if (!stats.isFile()) return null
    if (stats.size > maxBytes) return 'too-large'
    const real = await realpath(absolute)
    if (real !== absolute || !real.startsWith(`${rootReal}${sep}`)) return null
    const buffer = Buffer.alloc(stats.size)
    const { bytesRead } = await file.read(buffer, 0, stats.size, 0)
    return buffer.subarray(0, bytesRead)
  } catch {
    return null
  } finally {
    await file?.close().catch(() => undefined)
  }
}

const decoder = new TextDecoder('utf-8', { fatal: true })

/** UTF-8 text without a NUL byte; null for anything else (a binary file named `.js`). */
function decodeText(bytes: Buffer): string | null {
  if (bytes.includes(0)) return null
  try {
    return decoder.decode(bytes).replace(/^\uFEFF/, '')
  } catch {
    return null
  }
}
