// When the signed-in account last called a deprecated surface, from `GET
// /account/deprecated-calls`: pure, so that the Design tab's line is decided here and tested.

/** One row of the answer: a surface, how many calls, the last one. */
export interface DeprecatedCall {
  surface: string
  calls: number
  lastCalledAt: string
}

/** The surfaces CI reaches (`check --conformance`), and those coding agents reach (MCP tools). */
const CI_SURFACES: ReadonlySet<string> = new Set(['conformance_route'])
const AGENT_SURFACES: ReadonlySet<string> = new Set([
  'mcp_get_code_conformance',
  'mcp_list_undocumented_processes',
])

/** The latest call among `surfaces`, or null when none was made. */
export function latestCall(
  calls: readonly DeprecatedCall[],
  surfaces: ReadonlySet<string>,
): string | null {
  let latest: string | null = null
  for (const call of calls) {
    if (!surfaces.has(call.surface) || call.calls < 1) continue
    if (latest === null || Date.parse(call.lastCalledAt) > Date.parse(latest)) {
      latest = call.lastCalledAt
    }
  }
  return latest
}

/** When CI and coding agents last called a deprecated surface (null when never). */
export function deprecatedCallsSummary(calls: readonly DeprecatedCall[]) {
  return { ci: latestCall(calls, CI_SURFACES), agents: latestCall(calls, AGENT_SURFACES) }
}
