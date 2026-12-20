import { errorMessage, type FetchLike, REQUEST_TIMEOUT_MS } from './api.ts'
import { CliError } from './errors.ts'

/** The verdicts a requirement may have, as the API names them. */
export const REQUIREMENT_VERDICTS = ['met', 'partial', 'not_met', 'undecidable'] as const
export type RequirementVerdictValue = (typeof REQUIREMENT_VERDICTS)[number]

/** What the CLI reads of a requirement's latest verdict. */
export type RequirementVerdict = {
  verdict: RequirementVerdictValue
  commit: string
  stale: boolean
  /** `open`, `done`, or `dismissed` (the owner judged the verdict wrong). */
  resolution: string
  evidence: { path: string; fromLine: number; toLine: number; url: string | null }[]
  provider: { kind: string; model: string }
}

/** What the CLI reads of one requirement of `GET /projects/:id/requirements/status`. */
export type RequirementStatus = {
  id: number
  statement: string
  category: string
  priority: 'must' | 'should'
  verdict: RequirementVerdict | null
}

/** What the CLI reads of `GET /projects/:id/requirements/status`. */
export type RequirementStatusReport = {
  project: { id: number }
  requirements: RequirementStatus[]
}

function isVerdict(value: unknown): value is RequirementVerdict {
  const verdict = value as RequirementVerdict | null
  return (
    (REQUIREMENT_VERDICTS as readonly unknown[]).includes(verdict?.verdict) &&
    typeof verdict?.commit === 'string' &&
    typeof verdict.stale === 'boolean' &&
    typeof verdict.resolution === 'string' &&
    Array.isArray(verdict.evidence)
  )
}

function isRequirementStatusReport(value: unknown): value is RequirementStatusReport {
  const report = value as RequirementStatusReport | null
  return (
    typeof report?.project?.id === 'number' &&
    Array.isArray(report.requirements) &&
    report.requirements.every(
      (requirement) =>
        typeof requirement?.id === 'number' &&
        typeof requirement.statement === 'string' &&
        (requirement.priority === 'must' || requirement.priority === 'should') &&
        (requirement.verdict === null || isVerdict(requirement.verdict)),
    )
  )
}

/**
 * `GET /projects/:id/requirements/status`: each requirement of the project with its latest stored
 * verdict (none is computed for the call, no model is called). The key needs the `read` ability.
 * Redirects are not followed, so the key is never sent to another host.
 */
export async function fetchRequirementStatus(options: {
  apiUrl: string
  apiKey: string
  projectId: number
  fetch?: FetchLike
}): Promise<RequirementStatusReport> {
  const url = `${options.apiUrl}/projects/${options.projectId}/requirements/status`
  const doFetch = options.fetch ?? fetch
  let response: Response
  try {
    response = await doFetch(url, {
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
    if (!isRequirementStatusReport(body)) {
      throw new CliError(`Unexpected answer from ${options.apiUrl}: is it a Coreloom UML API?`)
    }
    return body
  }

  const message = errorMessage(body)
  switch (response.status) {
    case 401:
      throw new CliError('The API key was refused: it may be expired or revoked.')
    case 403:
      throw new CliError('The API key lacks the read ability.')
    case 404:
      throw new CliError(
        `${message && message !== 'Not found' ? message : 'Not found'} (project ` +
          `${options.projectId}). Check the id, and that requirement verdicts, requirements and ` +
          'code maps are turned on for your account.',
      )
    case 429:
      throw new CliError('Too many requests: try again in a minute.')
    default:
      if (response.status >= 300 && response.status < 400) {
        throw new CliError(`${options.apiUrl} answered with a redirect: pass the API's own URL.`)
      }
      throw new CliError(`The API answered ${response.status}${message ? `: ${message}` : ''}.`)
  }
}
