// One agent conventions configuration, as the API answers it, for the screens that attach tools
// and choose what a role may use. Typed with the app's own types, so a change of shape fails
// `check-types`.
import type { AgentConfig } from '../../src/lib/agent-configs'

export const CONFIG_ID = 12

type Tool = AgentConfig['tools'][number]

export const githubCli: Tool = {
  id: 31,
  kind: 'cli',
  slug: 'github-cli',
  name: 'GitHub CLI',
  source: 'builtin',
  instructions: 'Use gh for issues, pull requests and whether CI passed.',
  env: [],
  registry: null,
  values: [],
  createdAt: '2026-12-22T08:00:00.000Z',
  updatedAt: '2026-12-22T08:00:00.000Z',
}

export const agentConfig = (tools: Tool[] = []): AgentConfig => ({
  id: CONFIG_ID,
  projects: [],
  name: 'House conventions',
  targets: ['claude-code'],
  notes: null,
  revision: 1,
  createdAt: '2026-12-22T08:00:00.000Z',
  updatedAt: '2026-12-22T08:00:00.000Z',
  ruleSections: [],
  readyRules: [],
  rules: [],
  roles: [],
  teams: [],
  head: null,
  workflows: [],
  tools,
  skills: [],
  diagrams: [],
})
