import type { AgentContextFile, Recommendation } from '@coreloom-uml/catalog'
import { CliError } from './errors.ts'
import { printable } from './printable.ts'

/**
 * A skill as the API lists it (`SkillSuggestion` in the catalog), reduced to what the CLI prints.
 * Generations made before the skills catalog hold empty lists.
 */
export type GenerationSkill = { id?: unknown; name?: unknown; url?: unknown }

/**
 * Which files to pull: those of a configuration by its own id, or those made for a project. With
 * both (a manifest), the project is asked for: several projects may follow the configuration, each
 * with files of its own, and the project may follow others later.
 */
export type Source = { configId: number; projectId?: number } | { projectId: number }

/** "configuration 3", "project 7" or "project 7 (configuration 3)", for messages. */
export function describeSource(source: Source): string {
  const config = 'configId' in source ? `configuration ${source.configId}` : null
  if (source.projectId === undefined) return config ?? ''
  return `project ${source.projectId}${config ? ` (${config})` : ''}`
}

export type ProjectRef = { id: number; name: string }

/** The API's 409: several projects follow the configuration, and nothing says whose files to pull. */
export class ProjectRequired extends CliError {
  readonly projects: ProjectRef[]

  constructor(projects: ProjectRef[]) {
    const commands = projects.map(({ id, name }) => `  coreloom-uml pull --project ${id}  ${name}`)
    super(
      'Several projects can follow the same agent conventions, each with its own files. Pull those of ' +
        `this repository's project:\n${commands.join('\n')}`,
    )
    this.projects = projects
  }
}

/** The projects of a list the API sent, nothing else. */
export function projectRefs(value: unknown): ProjectRef[] {
  return Array.isArray(value)
    ? value.flatMap((item) =>
        Number.isSafeInteger(item?.id) && typeof item.name === 'string'
          ? [{ id: item.id, name: item.name }]
          : [],
      )
    : []
}

/** `GET /agent-configs/:id/generations/latest`, reduced to what the CLI reads. */
export type Generation = {
  id: number
  /** The conventions it belongs to, which `mcp run` names; older APIs send none. */
  agentConfigId: number | null
  /** The project it was made for; null outside any, and from older APIs. */
  projectId: number | null
  revision: number
  catalogVersion: string
  files: AgentContextFile[]
  recommendations: Recommendation[]
  /**
   * `held`: the slugs of the skills the configuration holds, which `pull` installs. `copies`: the
   * copy of each that was served when it was generated, the one installed; null from an API that
   * records none, which then serves the newest.
   */
  skills: {
    compatible: GenerationSkill[]
    conflicting: GenerationSkill[]
    held: string[]
    copies: { slug: string; versionId: number }[] | null
  }
  /** The tools it was rendered for: where the held skills go. Older APIs send none. */
  targets: string[]
}

export type FetchLike = typeof fetch

/** Longest wait for the API before giving up. */
export const REQUEST_TIMEOUT_MS = 30_000

function latestGenerationUrl(apiUrl: string, source: Source): string {
  return 'configId' in source && source.projectId === undefined
    ? `${apiUrl}/agent-configs/${source.configId}/generations/latest`
    : `${apiUrl}/projects/${source.projectId}/agent-config/generations/latest`
}

/** The message of an API error body, made safe for a terminal (`printable`), or null. */
export function errorMessage(body: unknown): string | null {
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message
  return typeof message === 'string' ? printable(message) : null
}

/** The strings of a list the API sent, nothing else. */
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []
}

/** A database id the API sent, or null. */
function rowId(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

function isGeneration(value: unknown): value is Generation {
  const generation = value as Generation | null
  return (
    typeof generation?.id === 'number' &&
    typeof generation.revision === 'number' &&
    Array.isArray(generation.files) &&
    generation.files.every(
      (file) =>
        typeof file?.path === 'string' &&
        typeof file.content === 'string' &&
        typeof file.blockHash === 'string',
    )
  )
}

/**
 * Fetches the configuration's latest generation with the API key (`read` ability is enough). Redirects
 * are not followed, so the key is never sent to another host.
 */
export async function fetchLatestGeneration(options: {
  apiUrl: string
  apiKey: string
  source: Source
  fetch?: FetchLike
}): Promise<Generation> {
  const doFetch = options.fetch ?? fetch
  let response: Response
  try {
    response = await doFetch(latestGenerationUrl(options.apiUrl, options.source), {
      headers: { Authorization: `Bearer ${options.apiKey}`, Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new CliError(`Could not reach ${options.apiUrl}: ${reason}`)
  }

  const body: unknown = await response.json().catch(() => null)
  if (response.ok) {
    const generation = (body as { generation?: unknown } | null)?.generation
    if (!isGeneration(generation)) {
      throw new CliError(`Unexpected answer from ${options.apiUrl}: is it a Coreloom UML API?`)
    }
    return {
      ...generation,
      agentConfigId: rowId(generation.agentConfigId),
      projectId: rowId(generation.projectId),
      recommendations: Array.isArray(generation.recommendations) ? generation.recommendations : [],
      skills: {
        compatible: Array.isArray(generation.skills?.compatible)
          ? generation.skills.compatible
          : [],
        conflicting: Array.isArray(generation.skills?.conflicting)
          ? generation.skills.conflicting
          : [],
        held: strings(generation.skills?.held),
        copies: Array.isArray(generation.skills?.copies)
          ? generation.skills.copies.filter(
              (copy) =>
                typeof copy?.slug === 'string' &&
                Number.isSafeInteger(copy.versionId) &&
                copy.versionId > 0,
            )
          : null,
      },
      targets: strings(generation.targets),
    }
  }

  const projects = projectRefs((body as { error?: { projects?: unknown } } | null)?.error?.projects)
  if (response.status === 409 && projects.length > 0) throw new ProjectRequired(projects)
  switch (response.status) {
    case 401:
      throw new CliError('The API key was refused: it may be expired or revoked.')
    case 403:
      throw new CliError('The API key lacks the read ability.')
    case 404:
      throw new CliError(
        `${errorMessage(body) ?? 'Not found'} (${describeSource(options.source)}). Check the id, ` +
          'and generate the conventions in the app first.',
      )
    case 429:
      throw new CliError('Too many requests: try again in a minute.')
    default:
      if (response.status >= 300 && response.status < 400) {
        throw new CliError(`${options.apiUrl} answered with a redirect: pass the API's own URL.`)
      }
      throw new CliError(
        `The API answered ${response.status}${errorMessage(body) ? `: ${errorMessage(body)}` : ''}.`,
      )
  }
}
