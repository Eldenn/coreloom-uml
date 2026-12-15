import logger from '@adonisjs/core/services/logger'

/** What an agent reads when a write failed for a reason of the server's (a lock, a constraint). */
export const NOTHING_STORED =
  'Something went wrong on the server: nothing was stored. Try again later.'

/**
 * Runs a tool's write and turns any exception into a fixed tool error. The MCP SDK would otherwise
 * answer `error.message`, which for a database error holds the SQL and its bound values. The log
 * holds the tool, the ids given and the error's name and code, never its message.
 */
export async function writeOrFail<T>(
  tool: string,
  ids: Record<string, number>,
  write: () => Promise<T>,
): Promise<T | { content: { type: 'text'; text: string }[]; isError: true }> {
  try {
    return await write()
  } catch (error) {
    const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown }
    logger.error(
      {
        tool,
        ...ids,
        errorName: String(name),
        errorCode: code === undefined ? null : String(code),
      },
      'mcp tool write failed',
    )
    return { content: [{ type: 'text', text: NOTHING_STORED }], isError: true }
  }
}
