import { access, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Source } from './api.ts'
import { CliError } from './errors.ts'

/** The manifest's name, at the repository root. It holds no secret and can be committed. */
export const MANIFEST_FILE = '.coreloom-uml.json'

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

export async function readManifest(root: string): Promise<Manifest | null> {
  let text: string
  try {
    text = await readFile(join(root, MANIFEST_FILE), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  let value: Record<string, unknown>
  try {
    value = JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new CliError(`${MANIFEST_FILE} is not valid JSON.`)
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
    throw new CliError(`${MANIFEST_FILE} is malformed: delete it and pull again with --config.`)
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

export async function writeManifest(root: string, manifest: Manifest): Promise<void> {
  const files = [...manifest.files].sort((a, b) => a.path.localeCompare(b.path))
  await writeFile(
    join(root, MANIFEST_FILE),
    `${JSON.stringify({ ...manifest, files }, null, 2)}\n`,
    'utf8',
  )
}

/**
 * The closest folder from `cwd` up that holds the manifest: a coding tool may start a server from
 * a subfolder of the repository. `null` when none does.
 */
export async function findManifestRoot(cwd: string): Promise<string | null> {
  let folder = cwd
  for (;;) {
    try {
      await access(join(folder, MANIFEST_FILE))
      return folder
    } catch {
      const parent = dirname(folder)
      if (parent === folder) return null
      folder = parent
    }
  }
}
