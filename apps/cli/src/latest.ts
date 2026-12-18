import {
  type FetchLike,
  fetchLatestGeneration,
  type Generation,
  ProjectRequired,
  projectRefs,
  type Source,
} from './api.ts'
import type { Manifest } from './manifest.ts'
import { getJson } from './tools-api.ts'

export type ApiConnection = { apiUrl: string; apiKey: string; fetch?: FetchLike }

/** The body of a successful answer, or null: what is asked here only adds to a pull. */
async function read(connection: ApiConnection, path: string): Promise<unknown> {
  const { apiUrl, apiKey } = connection
  const answer = await getJson(`${apiUrl}${path}`, apiUrl, apiKey, connection.fetch ?? fetch)
  return answer.response.ok ? answer.body : null
}

/**
 * The project this repository's files were made for: the manifest's, else (a manifest older than
 * shared conventions) that of the generation it holds. Null when made outside any project,
 * undefined when nothing says.
 */
async function repositoryProject(
  connection: ApiConnection,
  manifest: Manifest,
): Promise<number | null | undefined> {
  if (manifest.projectId !== undefined) return manifest.projectId
  if (!('configId' in manifest) || manifest.generationId < 1) return undefined
  const body = (await read(
    connection,
    `/agent-configs/${manifest.configId}/generations/${manifest.generationId}`,
  )) as { generation?: { projectId?: unknown } } | null
  const projectId = body?.generation?.projectId
  return typeof projectId === 'number' || projectId === null ? projectId : undefined
}

/** Asks which project: the only one that follows the configuration now is not this repository's. */
async function otherProject(connection: ApiConnection, configId: number, projectId: number) {
  const body = (await read(connection, `/agent-configs/${configId}`)) as {
    config?: { projects?: unknown }
  } | null
  const name = projectRefs(body?.config?.projects).find(({ id }) => id === projectId)?.name
  return new ProjectRequired([{ id: projectId, name: name ?? `project ${projectId}` }])
}

/**
 * The latest generation for this repository: of `source` when one is named, else of what the
 * manifest follows. Never another project's without asking (`ProjectRequired`): the conventions a
 * manifest names may be followed by other projects since, and no longer by this one.
 */
export async function latestFor(
  connection: ApiConnection,
  manifest: Manifest | null,
  named?: Source,
): Promise<Generation> {
  const source = named ?? manifest
  if (!source) throw new Error('latestFor needs a source or a manifest')
  const of = (asked: Source) => fetchLatestGeneration({ ...connection, source: asked })
  if (!manifest || !('configId' in source) || source.projectId !== undefined) return of(source)

  const { configId } = source
  const own = await repositoryProject(connection, manifest)
  if (!named && typeof own === 'number') return of({ projectId: own })
  try {
    const generation = await of({ configId })
    const { projectId } = generation
    if (projectId !== null && projectId !== own)
      throw await otherProject(connection, configId, projectId)
    return generation
  } catch (error) {
    if (error instanceof ProjectRequired && error.projects.some(({ id }) => id === own))
      return of({ projectId: own as number })
    throw error
  }
}
