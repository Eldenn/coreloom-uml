/** Longest value a tool's variable takes (a token, a key, a URL). */
export const AGENT_TOOL_VALUE_MAX_LENGTH = 4096

/** Characters of a value kept in clear (`valueHint`) for the screen to tell values apart. */
export const AGENT_TOOL_VALUE_HINT_LENGTH = 4

/** Reads of the values by one API token per minute (`coreloom-uml mcp run`, one per server start). */
export const AGENT_TOOL_VALUE_READS_PER_MINUTE = 60

/** What a sealed value is bound to besides its owner: a ciphertext moved elsewhere never opens. */
export const AGENT_TOOL_SECRET_PURPOSE = 'agent-tool-value'

/**
 * Hosts a request may reach the values, or a GitHub token, over without TLS: the developer's own
 * machine, and that machine as a container on it names it.
 */
export const AGENT_TOOL_VALUES_LOCAL_HOSTS = [
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'host.docker.internal',
] as const
