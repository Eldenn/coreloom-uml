/** An entry of `GET /v0.1/servers` around `server`. */
export function entry(server: Record<string, unknown>, meta: Record<string, unknown> = {}) {
  return {
    server: {
      $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
      version: '1.2.0',
      ...server,
    },
    _meta: {
      'io.modelcontextprotocol.registry/official': {
        status: 'active',
        updatedAt: '2026-12-01T10:00:00Z',
        isLatest: true,
        ...meta,
      },
    },
  }
}
