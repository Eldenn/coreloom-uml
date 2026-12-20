/**
 * The deprecation of diagram conformance for CI and coding agents: `GET
 * /projects/:id/code-maps/conformance` (`coreloom-uml check --conformance`), and the MCP tools
 * `get_code_conformance` and `list_undocumented_processes`. They keep answering as before, plus
 * this signal while `requirement-verdicts` is on for the caller (the replacement answers 404
 * otherwise). PENDING THE OWNER'S DECISION: both dates are a first proposal, kept here only.
 * - `deprecatedAt`: when the signal starts (the `Deprecation` header, RFC 9745).
 * - `sunset`: the earliest date the old surfaces may go (the `Sunset` header, RFC 8594).
 * - `minimumDays`, `quietDays`: removal is allowed once `minimumDays` have passed since
 *   `deprecatedAt` and no call reached the old surfaces on the instance for `quietDays`
 *   (`deprecated_api_calls` keeps what tells it). Not enforced by code: the owner decides.
 * - `link`: what to read to move (the `Link` header, `rel="deprecation"`).
 */
export const CONFORMANCE_DEPRECATION = {
  deprecatedAt: '2026-12-21T00:00:00Z',
  sunset: '2027-06-30T00:00:00Z',
  minimumDays: 90,
  quietDays: 30,
  link: 'https://github.com/Eldenn/coreloom-uml/blob/main/apps/cli/README.md#moving-from-check---conformance',
  replacement: 'coreloom-uml check --requirements',
} as const
