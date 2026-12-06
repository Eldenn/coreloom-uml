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

/** The workspace's MCP servers, the same file as Claude Code's. */
const MCP_FILE = '.mcp.json'

/**
 * Verified 2026-11-08: GitHub Copilot reads AGENTS.md as project instructions, as an
 * alternative to `.github/copilot-instructions.md`, and the Copilot agent also finds nested
 * ones. In VS Code's local agent, `chat.useAgentsMdFile` includes the root file and
 * `chat.useNestedAgentsMdFiles` (experimental, off by default) the nested ones. No pointer
 * needed.
 * MCP page (the third source) read 2026-11-11: new Copilot configurations use a top-level
 * `mcpServers` object in `~/.copilot/mcp-config.json` (`$COPILOT_HOME/mcp-config.json` when set),
 * not `.vscode/mcp.json`; `${NAME}` references an environment variable. Read again 2026-12-06:
 * `.vscode/mcp.json` (`servers`) is "an editor-managed file for the deprecated Local harness",
 * which the harness "doesn't read directly"; a workspace's servers go in `.mcp.json` at its root,
 * `mcpServers.<name>` with `type` (`stdio`: `command`, `args`; `http`: `url`), the same format as
 * Claude Code's, read whether or not the experimental `chat.mcp.workspaceRootConfig.enabled`
 * (which only offers it in the guided setup) is on.
 */
export const githubCopilot: TargetTemplate = {
  target: Target.GithubCopilot,
  name: 'GitHub Copilot',
  verifiedOn: '2026-12-06',
  sources: [
    'https://code.visualstudio.com/docs/agent-customization/custom-instructions',
    'https://code.visualstudio.com/docs/agents/reference/custom-instructions-reference',
    'https://code.visualstudio.com/docs/agents/reference/mcp-configuration',
  ],
  readsAgentsMd: true,
  settings: (context: TargetContext) => {
    const servers = jsonServers(context, 'mcpServers', { type: true })
    return servers ? { path: MCP_FILE, content: JSON.stringify(servers, null, 2) } : null
  },
  recommendations: (context) => [
    {
      title: 'GitHub Copilot in VS Code',
      body: 'Copilot reads AGENTS.md as the project instructions. In VS Code, check that the `chat.useAgentsMdFile` setting is on; turn on `chat.useNestedAgentsMdFiles` too if you add AGENTS.md files in subfolders.',
    },
    ...(hasServers(context)
      ? [
          {
            title: 'MCP servers',
            body: `${serversIntro(context, MCP_FILE)} Claude Code reads the same file.`,
          },
        ]
      : []),
    ...liveAccess(
      context,
      mcpRecommendation(
        'Then add to `~/.copilot/mcp-config.json` (the key stays in your environment):',
        'json',
        mcpServersJson({
          type: 'http',
          url: MCP_SERVER_URL,
          headers: { Authorization: `Bearer \${${MCP_KEY_ENV}}` },
        }),
      ),
    ),
  ],
}
