import { Target } from '../targets.ts'
import {
  hasServers,
  jsonServers,
  liveAccess,
  MCP_KEY_ENV,
  MCP_SERVER_URL,
  mcpRecommendation,
  mcpServersJson,
  serversIntro,
} from './mcp.ts'
import type { TargetContext, TargetTemplate } from './types.ts'

/** The project's MCP servers. */
const MCP_FILE = '.cursor/mcp.json'

/**
 * Verified 2026-11-08: Cursor picks up AGENTS.md at the project root automatically. Its
 * documentation does not cover nested AGENTS.md files, so none are suggested.
 * MCP page read 2026-11-11: `mcpServers` in `.cursor/mcp.json` (project) or `~/.cursor/mcp.json`,
 * a remote server as `url` + `headers`, an environment variable as `${env:NAME}`. Read again
 * 2026-12-05 (the page now redirects to Grok Build's, same format): a local server is `command` +
 * `args`, with no `type`.
 */
export const cursor: TargetTemplate = {
  target: Target.Cursor,
  name: 'Cursor',
  verifiedOn: '2026-12-05',
  sources: ['https://cursor.com/help/customization/rules', 'https://cursor.com/docs/context/mcp'],
  readsAgentsMd: true,
  settings: (context: TargetContext) => {
    const servers = jsonServers(context, 'mcpServers', { type: false })
    return servers ? { path: MCP_FILE, content: JSON.stringify(servers, null, 2) } : null
  },
  recommendations: (context) => [
    {
      title: 'Cursor reads the root AGENTS.md',
      body: 'Cursor loads AGENTS.md from the repository root automatically. Its documentation does not cover AGENTS.md files in subfolders, so keep folder-specific conventions in the root file.',
    },
    ...(hasServers(context)
      ? [
          {
            title: 'MCP servers',
            body: serversIntro(context, MCP_FILE),
          },
        ]
      : []),
    ...liveAccess(
      context,
      mcpRecommendation(
        'Then add to `.cursor/mcp.json` (the key stays in your environment):',
        'json',
        mcpServersJson({
          url: MCP_SERVER_URL,
          headers: { Authorization: `Bearer \${env:${MCP_KEY_ENV}}` },
        }),
      ),
    ),
  ],
}
