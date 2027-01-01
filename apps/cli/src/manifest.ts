import { access, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Source } from './api.ts'
import { CliError } from './errors.ts'
import { resolveSafePath } from './paths.ts'

/** The manifest, from the repository root. It holds no secret and can be committed. */
export const MANIFEST_FILE = '.coreloom/uml.json'
/** Where it was before `MANIFEST_FILE_SINCE`: still read, and moved by `pull`. */
export const LEGACY_MANIFEST_FILE = '.coreloom-uml.json'
/** The first version of this CLI that reads `MANIFEST_FILE`. */
export const MANIFEST_FILE_SINCE = '0.6.0'

const WORKFLOWS_DIRECTORY = '.github/workflows'
const INSTALLED_CLI = /@coreloom-uml\/cli@(\d+)\.(\d+)\.\d+/g

export type ManifestFile = {
  path: string
  /** Hash of the block as the CLI last wrote it: a different local hash means a hand edit. */
  blockHash: string
  /** For a JSON settings file, the object last merged into it (see `json-settings.ts`). */
  content?: string
  /** `role` for a file managed whole, from its first line to its last (no block markers). */
  kind?: 'role'
}

/** Both ids when the files were made for a project; older manifests hold one or the other. */
export type Manifest = Source & {
  apiUrl?: string
  generationId: number
  revision: number
  files: ManifestFile[]
}

/** The manifest `root` holds, as a path from it, or `null`. */
export async function findManifestFile(root: string): Promise<string | null> {
  for (const file of [MANIFEST_FILE, LEGACY_MANIFEST_FILE]) {
    const found = await access(join(root, file)).then(
      () => true,
      () => false,
    )
    if (found) return file
  }
  return null
}

export async function readManifest(root: string): Promise<Manifest | null> {
  const manifestFile = await findManifestFile(root)
  if (!manifestFile) return null
  const text = await readFile(join(root, manifestFile), 'utf8')
  let value: Record<string, unknown>
  try {
    value = JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new CliError(`${manifestFile} is not valid JSON.`)
  }
  const source = readSource(value)
  if (
    !source ||
    !Array.isArray(value.files) ||
    !value.files.every(
      (file) =>
        typeof file?.path === 'string' &&
        typeof file.blockHash === 'string' &&
        (file.content === undefined || typeof file.content === 'string') &&
        (file.kind === undefined || file.kind === 'role'),
    )
  ) {
    throw new CliError(`${manifestFile} is malformed: delete it and pull again with --config.`)
  }
  return {
    ...(typeof value.apiUrl === 'string' ? { apiUrl: value.apiUrl } : {}),
    ...source,
    generationId: Number(value.generationId) || 0,
    revision: Number(value.revision) || 0,
    files: value.files,
  }
}

function readSource(value: Record<string, unknown>): Source | null {
  const project = Number.isInteger(value.projectId)
    ? { projectId: value.projectId as number }
    : null
  if (Number.isInteger(value.configId)) return { configId: value.configId as number, ...project }
  return project
}

/** Writes the manifest at `file`, and takes it away from the other place it can have. */
export async function writeManifest(
  root: string,
  manifest: Manifest,
  file: typeof MANIFEST_FILE | typeof LEGACY_MANIFEST_FILE = MANIFEST_FILE,
): Promise<void> {
  const files = [...manifest.files].sort((a, b) => a.path.localeCompare(b.path))
  const target = await resolveSafePath(root, file)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, `${JSON.stringify({ ...manifest, files }, null, 2)}\n`, 'utf8')
  const other = file === MANIFEST_FILE ? LEGACY_MANIFEST_FILE : MANIFEST_FILE
  await rm(await resolveSafePath(root, other), { force: true })
}

/**
 * The first of `paths`, or of the repository's workflows, that installs a version of this CLI from
 * before `MANIFEST_FILE`: a CI or a container would no longer find the manifest once moved.
 */
export async function findOlderCli(root: string, paths: readonly string[]): Promise<string | null> {
  const workflows = await readdir(join(root, WORKFLOWS_DIRECTORY)).catch(() => [])
  const candidates = [...paths, ...workflows.map((name) => `${WORKFLOWS_DIRECTORY}/${name}`)]
  for (const path of candidates) {
    const text = await readFile(join(root, path), 'utf8').catch(() => '')
    if ([...text.matchAll(INSTALLED_CLI)].some(isBeforeManifestFile)) return path
  }
  return null
}

function isBeforeManifestFile([, major, minor]: RegExpExecArray): boolean {
  const [sinceMajor = 0, sinceMinor = 0] = MANIFEST_FILE_SINCE.split('.').map(Number)
  return Number(major) < sinceMajor || (Number(major) === sinceMajor && Number(minor) < sinceMinor)
}

/**
 * The closest folder from `cwd` up that holds the manifest: a coding tool may start a server from
 * a subfolder of the repository. `null` when none does.
 */
export async function findManifestRoot(cwd: string): Promise<string | null> {
  let folder = cwd
  for (;;) {
    if (await findManifestFile(folder)) return folder
    const parent = dirname(folder)
    if (parent === folder) return null
    folder = parent
  }
}
