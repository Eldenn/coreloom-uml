/**
 * The deprecated surfaces whose calls are counted per account (`deprecated_api_calls`), so that
 * the owner can see who still calls them and the instance can tell when they fell quiet. A plain
 * string column: a new surface needs no migration.
 */
export const DeprecatedSurface = {
  /** `GET /projects/:id/code-maps/conformance`, what `coreloom-uml check --conformance` reads. */
  ConformanceRoute: 'conformance_route',
  /** The MCP tool `get_code_conformance`. */
  McpGetCodeConformance: 'mcp_get_code_conformance',
  /** The MCP tool `list_undocumented_processes`. */
  McpListUndocumentedProcesses: 'mcp_list_undocumented_processes',
} as const
export type DeprecatedSurface = (typeof DeprecatedSurface)[keyof typeof DeprecatedSurface]
export const DEPRECATED_SURFACES = Object.values(DeprecatedSurface)
