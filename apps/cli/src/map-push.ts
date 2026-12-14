import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import {
  EXTRACT_LIMITS,
  extractFromRepository,
  type ProjectLayout,
  type Repository,
  readLayout,
  readRepository,
} from '@coreloom-uml/code-extract'
import {
  type CodeMap,
  type CodeMapV1,
  cleanName,
  defaultGraphifyIgnore,
  importGraphify,
  toCodeMapV1,
} from '@coreloom-uml/codemap'
import type { FetchLike } from './api.ts'
import { type StoredCodeMap, uploadCodeMap } from './code-maps-api.ts'
import { CliError, ExitCode } from './errors.ts'
import { readGitInfo } from './git.ts'
import { obtainGraph, readGraphFile } from './graphify.ts'
import type { Io } from './io.ts'
import { readManifest } from './manifest.ts'
import { type CommandRunner, runCommand } from './run-command.ts'
import { requireApiKey, resolveApiUrl } from './settings.ts'

const gzipAsync = promisify(gzip)

/**
 * The map as sent: in format version 1 while it holds no fact of version 2 (always the case with
 * graphify alone), so that a server not yet reading version 2 keeps accepting it.
 */
function wireFormat(map: CodeMap): CodeMap | CodeMapV1 {
  return toCodeMapV1(map) ?? map
}

/** The API's upload limit (`CODE_MAP_LIMITS.uploadSize`), checked before anything is sent. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024

type ReadMap =
  | { ok: true; map: CodeMap; excluded: number; skipped: { nodes: number; edges: number } }
  | { ok: false; problems: string[] }

type ReadMapInput = {
  graph: unknown
  repository: Repository
  layout: ProjectLayout
  cwd: string
  labels: { repository?: string; branch?: string; commit?: string; generatedAt: string }
  /** Epoch milliseconds past which the extractor stops (and counts what it left). */
  deadline: number
}

/** Characters of an extractor problem shown in a warning. */
const MAX_REASON_LENGTH = 300

/** A short, printable reason: no control or format character of the repository reaches a terminal. */
function printable(text: string): string {
  return cleanName(text).slice(0, MAX_REASON_LENGTH)
}

/**
 * graphify's graph and what the extractors read in the working directory (routes, tables,
 * validators... `@coreloom-uml/code-extract`, which parses the files and never runs them), as
 * one map. When the extractors cannot build it, or throw, graphify's map alone (with the
 * repository's import aliases), and a warning saying why.
 */
function readCodeMap(input: ReadMapInput, io: Io): ReadMap {
  const { graph, repository, layout, cwd, labels, deadline } = input
  let extracted: ReturnType<typeof extractFromRepository>
  try {
    extracted = extractFromRepository(
      repository,
      { graph, graphRoot: cwd, layout, ...labels },
      deadline,
    )
  } catch (error) {
    // A bug of the extractor never costs the push: graphify's map goes, with the reason.
    const message = error instanceof Error ? error.message : String(error)
    extracted = { ok: false, problems: [`the extractor failed (${message})`] }
  }
  if (extracted.ok) {
    const { found, parsed, unparsed, skipped } = extracted.stats
    const left =
      unparsed.syntax + unparsed.depth + Object.values(skipped).reduce((a, b) => a + b, 0)
    io.log(
      `Read from the code: ${plural(found.routes, 'route')}, ${plural(found.tables, 'table')}, ` +
        `${plural(found.models, 'model')}, ${plural(found.validators, 'validator')}, ` +
        `${plural(found.externals, 'outside service')} (${plural(parsed, 'file')} parsed, ` +
        `${plural(left, 'file')} left unread).`,
    )
    return {
      ok: true,
      map: extracted.map,
      excluded: extracted.stats.excluded,
      skipped: extracted.stats.graphSkipped,
    }
  }
  const imported = importGraphify(graph, {
    root: cwd,
    aliases: { aliases: layout.aliases, dependencies: layout.dependencies },
    ...labels,
  })
  if (!imported.ok) return imported
  io.warn(
    `Routes, tables and validators could not be read from the code: ${printable(extracted.problems[0] ?? '')}`,
  )
  return imported
}

const COMMIT = /^[0-9a-f]{7,64}$/i
/** `CODE_MAP_LIMITS.branch` in the API. */
const MAX_BRANCH_LENGTH = 200

export type MapPushOptions = {
  cwd: string
  io: Io
  env?: NodeJS.ProcessEnv
  apiUrl?: string
  /** The project's id; else the one in `.coreloom-uml.json`, when it names a project. */
  project?: string
  /** An existing `graph.json`, instead of running graphify. */
  graph?: string
  repository?: string
  branch?: string
  commit?: string
  /** Build the map and print what would be sent, without sending it. */
  dryRun?: boolean
  fetch?: FetchLike
  run?: CommandRunner
  /** The map's date, for tests. */
  now?: () => Date
}

export function parseProjectId(raw: string): number {
  const id = Number(raw)
  if (!Number.isInteger(id) || id < 1) throw new CliError(`Invalid project id: ${raw}`)
  return id
}

function parseRepositoryUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new CliError(`Invalid repository URL: ${raw}`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new CliError(`The repository URL must use http or https: ${raw}`)
  }
  if (url.username || url.password) {
    throw new CliError('The repository URL must not carry credentials.')
  }
  return url.toString()
}

export function plural(count: number, word: string): string {
  return `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`
}

/**
 * `map push`: maps the code of the repository at `cwd` with graphify (or reads a `graph.json`),
 * turns it into a `CodeMap` here, so that only names, paths and links leave the machine and
 * never the code, then sends it gzipped to the project. Labelled with the Git branch, commit and
 * `origin` remote unless told otherwise.
 */
export async function mapPush(options: MapPushOptions): Promise<ExitCode> {
  await pushCodeMap(options)
  return ExitCode.Ok
}

/** What `map push` does, answering with the map stored (null on a dry run). */
export async function pushCodeMap(options: MapPushOptions): Promise<StoredCodeMap | null> {
  const { cwd, io } = options
  const env = options.env ?? process.env
  const run = options.run ?? runCommand
  const dryRun = options.dryRun === true

  const manifest = await readManifest(cwd).catch(() => null)
  const projectRaw =
    options.project ??
    (manifest && 'projectId' in manifest ? String(manifest.projectId) : undefined)
  if (!projectRaw && !dryRun) {
    throw new CliError(
      'No project: pass --project <id> (the id in the URL of the project page, /projects/<id>).',
    )
  }
  const projectId = projectRaw ? parseProjectId(projectRaw) : null

  // Everything that can fail fast does, before graphify reads the code.
  let target: { apiUrl: string; apiKey: string } | null = null
  if (!dryRun) {
    const apiUrl = await resolveApiUrl(options.apiUrl, manifest?.apiUrl, env)
    const apiKey = await requireApiKey(env, apiUrl, 'write')
    target = { apiUrl, apiKey }
  }
  const repositoryUrl = options.repository ? parseRepositoryUrl(options.repository) : undefined
  if (options.commit && !COMMIT.test(options.commit)) {
    throw new CliError(`Invalid commit: ${options.commit} (expected a hexadecimal SHA).`)
  }

  const git = await readGitInfo(cwd, run, env)
  const label = {
    repositoryUrl: repositoryUrl ?? git.repositoryUrl,
    branch: (options.branch ?? git.branch)?.slice(0, MAX_BRANCH_LENGTH),
    commit: options.commit?.toLowerCase() ?? git.commit,
  }
  if (git.dirty && !options.graph && !options.commit) {
    io.warn(
      'The working tree has uncommitted changes: the map holds them, but is labelled with the ' +
        'last commit.',
    )
  }

  // One `totalMs` budget for the extractor's two steps (reading, then extracting), graphify's
  // own run left out of it: what reading spent is taken from what extracting gets.
  const readStarted = Date.now()
  const repository = await readRepository(cwd, { deadline: readStarted + EXTRACT_LIMITS.totalMs })
  const readMs = Date.now() - readStarted
  const layout = readLayout(repository.files)
  const source = await obtainGraph({
    cwd,
    io,
    run,
    env,
    ignore: defaultGraphifyIgnore(layout.packages),
    ...(options.graph ? { graph: options.graph } : {}),
  })
  const graph = await readGraphFile(source.path)
  const labels = {
    ...(label.repositoryUrl ? { repository: label.repositoryUrl } : {}),
    ...(label.branch ? { branch: label.branch } : {}),
    ...(label.commit ? { commit: label.commit } : {}),
    generatedAt: (options.now?.() ?? new Date()).toISOString(),
  }
  const deadline = Date.now() + Math.max(0, EXTRACT_LIMITS.totalMs - readMs)
  const read = readCodeMap({ graph, repository, layout, cwd, labels, deadline }, io)
  if (!read.ok) {
    throw new CliError(
      [`${source.path} could not be read as a code map:`, ...read.problems].join('\n  - '),
    )
  }

  const { map, skipped, excluded } = read
  const entries = map.nodes.filter((node) => node.entry).length
  io.log(
    `Code map: ${plural(map.header.nodeCount, 'node')}, ${plural(map.header.edgeCount, 'link')}, ` +
      `${plural(entries, 'entry point')} (${plural(excluded, 'node')} of tests, generated or ` +
      `vendored code, and ${plural(skipped.nodes, 'other node')} and ` +
      `${plural(skipped.edges, 'link')} of the graph left out).`,
  )
  const labelParts = [
    label.repositoryUrl,
    label.branch && `branch ${label.branch}`,
    label.commit && `commit ${label.commit.slice(0, 12)}`,
  ].filter(Boolean)
  if (labelParts.length > 0) io.log(`Labelled with ${labelParts.join(', ')}.`)

  const gzipped = await gzipAsync(JSON.stringify(wireFormat(map)))
  if (gzipped.byteLength > MAX_UPLOAD_BYTES) {
    throw new CliError(
      `The code map is ${(gzipped.byteLength / 1024 / 1024).toFixed(1)} MB gzipped, over the ` +
        `API's ${MAX_UPLOAD_BYTES / 1024 / 1024} MB: leave folders out in .graphifyignore.`,
    )
  }

  if (!target || projectId === null) {
    io.log(`Dry run: nothing sent (${(gzipped.byteLength / 1024).toFixed(0)} KB gzipped).`)
    return null
  }

  const stored = await uploadCodeMap({
    ...target,
    projectId,
    gzipped,
    ...(label.repositoryUrl ? { repositoryUrl: label.repositoryUrl } : {}),
    ...(label.branch ? { branch: label.branch } : {}),
    ...(label.commit ? { commitSha: label.commit } : {}),
    ...(options.fetch ? { fetch: options.fetch } : {}),
  })
  io.log(
    `Code map ${stored.id} stored in project ${stored.projectId}: ` +
      `${plural(stored.nodeCount, 'node')}, ${plural(stored.edgeCount, 'link')}.`,
  )
  return stored
}
