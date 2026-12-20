import type { HttpContext } from '@adonisjs/core/http'
import { CONFORMANCE_DEPRECATION } from '#app/code-maps/constants/conformance-deprecation'
import type { ConformanceDeprecationOutput } from '#app/code-maps/validators/code-maps-output'
import { DeprecatedSurface } from '#app/deprecated-calls/constants/deprecated-surface'

/*
 * The deprecation signal of diagram conformance (`CONFORMANCE_DEPRECATION`): a `deprecation`
 * field in the answer of each old surface, the `Deprecation`, `Sunset` and `Link` headers on the
 * route, and descriptions starting with "Deprecated:" on the MCP tools. Sent only while
 * `requirement-verdicts` is on for the caller: the replacements answer 404 otherwise.
 */

const SUNSET_DAY = CONFORMANCE_DEPRECATION.sunset.slice(0, 10)

/** What replaces each surface, and how its answer says so. */
const SIGNALS: Record<DeprecatedSurface, { replacement: string; message: string }> = {
  [DeprecatedSurface.ConformanceRoute]: {
    replacement: CONFORMANCE_DEPRECATION.replacement,
    message:
      `check --conformance is deprecated and may be removed on or after ${SUNSET_DAY}: use ` +
      `\`${CONFORMANCE_DEPRECATION.replacement}\`, which fails on the requirements' verdicts.`,
  },
  [DeprecatedSurface.McpGetCodeConformance]: {
    replacement: 'list_requirement_status',
    message:
      `get_code_conformance is deprecated and may be removed on or after ${SUNSET_DAY}: use ` +
      'list_requirement_status, or requirements_for_paths for the files you change.',
  },
  [DeprecatedSurface.McpListUndocumentedProcesses]: {
    replacement: 'list_processes',
    message:
      `list_undocumented_processes is deprecated and may be removed on or after ${SUNSET_DAY}: ` +
      'use list_processes, which lists the processes of the code graph by module (behind the code graph), or list_requirement_status.',
  },
}

/** The `deprecation` field of a surface's answer. Pure. */
export function conformanceDeprecation(surface: DeprecatedSurface): ConformanceDeprecationOutput {
  const { replacement, message } = SIGNALS[surface]
  return { message, replacement, sunset: CONFORMANCE_DEPRECATION.sunset }
}

/** The start of a deprecated MCP tool's description. Pure. */
export function deprecatedDescription(surface: DeprecatedSurface, description: string): string {
  return `Deprecated: ${SIGNALS[surface].message} ${description}`
}

/** The headers of a deprecated route (RFC 9745, RFC 8594, and its `Link`). Pure. */
export function deprecationHeaders(): Record<string, string> {
  const since = Math.floor(Date.parse(CONFORMANCE_DEPRECATION.deprecatedAt) / 1000)
  return {
    Deprecation: `@${String(since)}`,
    Sunset: new Date(CONFORMANCE_DEPRECATION.sunset).toUTCString(),
    ...(CONFORMANCE_DEPRECATION.link
      ? { Link: `<${CONFORMANCE_DEPRECATION.link}>; rel="deprecation"; type="text/html"` }
      : {}),
  }
}

/** Sets the deprecation headers on `response`. */
export function setDeprecationHeaders(response: HttpContext['response']): void {
  for (const [name, value] of Object.entries(deprecationHeaders())) response.header(name, value)
}
