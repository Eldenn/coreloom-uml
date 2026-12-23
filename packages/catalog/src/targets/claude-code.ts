import { oneLine, stripMarkers, wellFormed } from '../render/markdown.ts'
import { renderRoleBody } from '../render/role.ts'
import { teamLines } from '../render/team.ts'
import { deniedRights } from '../roles/matrix.ts'
import type { Right, Role } from '../roles/role.ts'
import { deniedTools, roleTools } from '../roles/tools.ts'
import { Target } from '../targets.ts'
import { isMcpTool, mcpServers, ToolKind } from '../tools.ts'
import {
  jsonServers,
  liveAccess,
  MCP_KEY_ENV,
  MCP_SERVER_NAME,
  MCP_SERVER_URL,
  mcpRecommendation,
  serversIntro,
} from './mcp.ts'
import type {
  RoleContext,
  RoleRender,
  TargetContext,
  TargetSettings,
  TargetTemplate,
} from './types.ts'

/**
 * Denied whatever the rules held. Bash rules match the command as the model writes it, so they stop
 * the usual form and are not a security boundary (the tool's documentation says so).
 */
const DEFAULT_DENY = [
  'Read(./.env)',
  'Read(./.env.*)',
  'Read(./secrets/**)',
  'Bash(git push *--force*)',
  'Bash(git push -f *)',
  'Bash(git push * -f)',
  'Bash(git push * -f *)',
  'Bash(rm -rf *)',
  'Bash(rm -fr *)',
]

/**
 * Verified 2026-11-11. Instructions: since v2.1.277 Claude Code reads AGENTS.md by itself, but
 * only when no CLAUDE.md exists and not in every session, while a CLAUDE.md that imports it
 * with `@path` works everywhere: the pointer stays.
 *
 * Settings (`.claude/settings.json`, shared project scope): a `permissions.allow` rule without
 * `*` matches one exact command and applies once the folder is trusted; `deny` wins over `allow`
 * from any scope and needs no trust; `Read(./path)` is relative to the current directory. A
 * `Stop` hook takes no matcher, runs with `sh -c` in the current directory, and exit code 2
 * sends its stderr to the model, which keeps working (at most 8 times in a row without a tool
 * call).
 *
 * MCP page read 2026-11-11: `claude mcp add --transport http <name> <url> --header "…"`, kept
 * in the local scope (outside the repository) unless `--scope project` is passed. Read again
 * 2026-12-05: the project scope is `.mcp.json` at the root, `mcpServers.<name>` with `type`
 * (`stdio`: `command`, `args`; `http`: `url`), and Claude Code asks before using a server of that
 * file for the first time.
 *
 * Container and network pages read 2026-11-12: a pinned version is installed with
 * `npm install -g @anthropic-ai/claude-code@X.Y.Z` and `DISABLE_AUTOUPDATER=1`;
 * `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` stops telemetry, error reports and feature-flag
 * fetches (Remote Control stops working with it). Requests go to `api.anthropic.com`; the token
 * exchange and refresh of a sign-in go to `platform.claude.com`. `--dangerously-skip-permissions`
 * is refused as root, and a container does not stop a session from sending out what it can read,
 * the credentials in `~/.claude` included.
 *
 * Roles. Subagents, permissions, permission modes and CLI reference pages read 2026-11-12. A
 * project agent is `.claude/agents/<name>.md`; `name` and `description` are required; `tools` is
 * an allowlist of bare tool names ("Tools the subagent can use, as a comma-separated string such
 * as `Read, Grep, Bash` or a YAML list. Inherits every tool available to subagents if omitted");
 * the page's example with `tools: Read, Grep, Glob, Bash` "can't edit files, write files, or use
 * any MCP tools". What `enforced` relies on:
 *
 * (a) Established: `tools` binds the session `claude --agent <name>` starts. "Pass
 *     `--agent <name>` to start a session where the main thread itself takes on that subagent's
 *     tool restrictions and model". Without `Bash` in the list no command runs at all, so every
 *     right the role lacks is refused by the tool.
 * (b) Not established: that `permissionMode: dontAsk` refuses every `Bash` command outside the
 *     `allow` rules. The sentence about `--agent` names "tool restrictions and model", not the
 *     permission mode, and a session takes its mode from "the `--permission-mode` flag, or
 *     `--dangerously-skip-permissions`", then `permissions.defaultMode`, then the built-in
 *     default: the agent's frontmatter is not in that list (the field is documented for an agent
 *     run as a subagent: "When the main conversation is in `default` or `dontAsk` mode, the
 *     subagent runs in the permission mode you set"). And where `dontAsk` does apply, it only
 *     "auto-denies every tool call that would otherwise prompt you": "Claude still runs actions
 *     that need no approval in Manual mode, such as file reads inside your working directories
 *     and read-only Bash commands. Actions matching your `permissions.allow` rules and calls
 *     approved by a PreToolUse hook run too", and those rules may come from the user's own
 *     settings, which the repository does not hold.
 * (c) Established: `--dangerously-skip-permissions` wins over the agent's `permissionMode`. It is
 *     "Equivalent to `--permission-mode bypassPermissions`", the first entry of the list above,
 *     and "When the main conversation is in `bypassPermissions`, `acceptEdits`, or auto mode, the
 *     subagent runs in that same mode and Claude Code ignores the `permissionMode` you set".
 *
 * Since (b) does not hold, a role with `Bash` has nothing enforced, `write` included: a shell
 * command can create or change a file, and the prompt that would stop it is answered by the
 * person, or skipped in the container. `permissionMode: dontAsk` is still written for a role
 * that runs checks without the shell nor `write` (it holds when the agent runs as a subagent), but
 * no right is called enforced because of it. A role that writes does not get it: every edit is a
 * call "that would otherwise prompt" in Manual mode, so it could change no file there.
 * (d) Established: an agent that may start others is refused nothing. `Agent` in its `tools` lets it
 *     start any agent, the built-in `general-purpose` included, which holds what it lacks: in a
 *     subagent's file "any type list inside the parentheses is ignored" (subagents page, read
 *     2026-12-17). So a team's lead and the main session's role have nothing enforced; members, which
 *     get no `Agent`, keep theirs.
 *
 * Tools of a role. Subagents page read again 2026-12-06: "The `tools` and `disallowedTools` fields
 * also take entries for a whole MCP server", `mcp__<server>__*` in `tools` giving "every tool from
 * one server", and a subagent otherwise inherits "the built-in tools and MCP tools available in
 * the main conversation". So the list names the servers of the tools the role may use: without
 * them a role could use none, since `tools` is an allowlist. A server left out is refused like a
 * right, by (a), and with `Bash` nothing is enforced for the same reason: a command can start the
 * server, `coreloom-uml mcp run` included. An API is called with `WebFetch` or a command, so a
 * denied API is refused only when the role has neither.
 */
export const claudeCode: TargetTemplate = {
  target: Target.ClaudeCode,
  name: 'Claude Code',
  verifiedOn: '2026-11-12',
  sources: [
    'https://code.claude.com/docs/en/memory',
    'https://code.claude.com/docs/en/permissions',
    'https://code.claude.com/docs/en/hooks',
    'https://code.claude.com/docs/en/mcp',
    'https://code.claude.com/docs/en/devcontainer',
    'https://code.claude.com/docs/en/network-config',
    'https://code.claude.com/docs/en/sub-agents',
    'https://code.claude.com/docs/en/permission-modes',
    'https://code.claude.com/docs/en/cli-reference',
  ],
  readsAgentsMd: false,
  pointer: { path: 'CLAUDE.md', body: '@AGENTS.md' },
  sandbox: {
    package: '@anthropic-ai/claude-code',
    version: '2.1.322',
    hosts: ['api.anthropic.com', 'platform.claude.com'],
    env: { DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    credential: 'set `ANTHROPIC_API_KEY`, or run `claude` and sign in',
    unattended: 'claude --dangerously-skip-permissions',
  },
  settings: (context: TargetContext) => [settingsFile(context), ...mcpFile(context)],
  role: renderRole,
  recommendations: (context) => [
    {
      title: 'Claude Code settings',
      body:
        context.checks.length > 0
          ? '`.claude/settings.json` denies reading secrets and destructive commands, allows your checks and runs them before Claude Code hands back. The allowed commands apply once you accept the workspace trust dialog.'
          : '`.claude/settings.json` denies reading secrets and destructive commands.',
    },
    ...(mcpFile(context).length > 0
      ? [
          {
            title: 'MCP servers',
            body: `${serversIntro(context, MCP_FILE)} In an interactive session, Claude Code asks you to approve each server of this file before it uses it.`,
          },
        ]
      : []),
    ...liveAccess(
      context,
      mcpRecommendation(
        'Then run, from the repository (the key is kept in your local Claude Code settings, not in the repository):',
        'sh',
        `claude mcp add --transport http ${MCP_SERVER_NAME} ${MCP_SERVER_URL} --header "Authorization: Bearer $${MCP_KEY_ENV}"`,
      ),
    ),
  ],
}

/** The project's MCP servers. */
const MCP_FILE = '.mcp.json'

function mcpFile(context: TargetContext): TargetSettings[] {
  const servers = jsonServers(context, 'mcpServers', { type: true })
  return servers ? [{ path: MCP_FILE, content: JSON.stringify(servers, null, 2) }] : []
}

function settingsFile({ checks, otherPackageManagers }: TargetContext): TargetSettings {
  return {
    path: '.claude/settings.json',
    content: JSON.stringify(
      {
        permissions: {
          ...(checks.length > 0 && { allow: checks.map((command) => `Bash(${command})`) }),
          deny: [...DEFAULT_DENY, ...otherPackageManagers.map((manager) => `Bash(${manager} *)`)],
        },
        ...(checks.length > 0 && {
          hooks: { Stop: [{ hooks: [{ type: 'command', command: stopCommand(checks) }] }] },
        }),
      },
      null,
      2,
    ),
  }
}

/** The agent file a role becomes, and what the session `claude --agent` starts refuses by itself. */
function renderRole(
  role: Role,
  { checks, container, tools: attached, place }: RoleContext,
): RoleRender {
  const has = (right: Right) => role.rights.includes(right)
  const starts = place?.kind === 'lead' || place?.kind === 'head'
  // A server name holds no double underscore (`TOOL_SLUG`), so `__*` takes exactly its tools.
  const servers = mcpServers(roleTools(role, attached)).map((server) => `mcp__${server.name}__*`)
  const tools = [
    'Read',
    'Grep',
    'Glob',
    ...(has('write') ? ['Edit', 'Write', 'NotebookEdit'] : []),
    ...(has('run-checks') ? ['Bash'] : []),
    ...(has('network') ? ['WebFetch', 'WebSearch'] : []),
    ...servers,
    // Without `Skill`, a session started as the main session's role could not open the workflows.
    ...(place?.kind === 'head' ? ['Skill'] : []),
    ...(starts ? ['Agent'] : []),
  ]
  // Without `Bash` the tool list leaves no way to do what the role lacks; with it, see (b) above;
  // with `Agent`, see (d).
  const enforced = has('run-checks') || starts ? [] : deniedRights(role)
  const denied = deniedTools(role, attached)
  const enforcedTools =
    has('run-checks') || starts
      ? []
      : denied
          // A command line tool is only ever an instruction, whatever the tool list leaves out.
          .filter((tool) => isMcpTool(tool) || (tool.kind === ToolKind.Api && !has('network')))
          .map((tool) => tool.slug)
  const frontmatter = [
    // A JSON string is a YAML double-quoted scalar: a slug such as `true` or `123` stays a string,
    // and nothing in a description can end the block. Half a surrogate pair is replaced, as
    // for Codex, rather than left to what a YAML reader makes of its escape.
    `name: ${JSON.stringify(role.slug)}`,
    `description: ${JSON.stringify(wellFormed(oneLine(stripMarkers(role.description))))}`,
    `tools: ${tools.join(', ')}`,
    ...(has('run-checks') && !has('shell') && !has('write') ? ['permissionMode: dontAsk'] : []),
  ]
  const body = renderRoleBody(role, {
    checks,
    instructionRights: deniedRights(role).filter((right) => !enforced.includes(right)),
    instructionTools: denied.filter((tool) => !enforcedTools.includes(tool.slug)),
    team: teamLines(role, place, { claudeCode: true }),
  })

  return {
    files: [
      {
        path: `.claude/agents/${role.slug}.md`,
        content: `---\n${frontmatter.join('\n')}\n---\n\n${body}`,
      },
    ],
    launch: `claude --agent ${role.slug}${container ? ' --dangerously-skip-permissions' : ''}`,
    enforced,
    enforcedTools,
  }
}

/**
 * Runs the checks from the project root; a failure goes to the model, which keeps working. Not while
 * a subagent works: the session stops to wait for it, and the files are half written. Claude Code
 * gives the hook what still runs (`background_tasks`, hooks page read 2026-12-17: "let hooks
 * distinguish 'session is done' from 'session is paused waiting for background work'"), then stops
 * again once it is back. Quotes of the conversation are escaped in that JSON, so they match nothing.
 */
function stopCommand(checks: string[]): string {
  return `grep -E '"type": *"subagent"' >/dev/null && exit 0; cd "$CLAUDE_PROJECT_DIR" && (${checks.join(' && ')}) >&2 || exit 2`
}
