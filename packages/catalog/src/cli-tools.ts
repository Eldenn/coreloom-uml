import type { AgentTool } from './tools.ts'

/*
 * The command line tools that can be attached: hand-picked, since installing one runs as root in
 * the development container before its firewall is up. How a tool is installed stays here, never in
 * a row, an input, an export or an answer. Types only are imported from `tools.ts`, which reads
 * this list when it loads.
 */

/** GitHub's `gh`, which Coreloom UML signs in for one repository. */
export const GITHUB_CLI_TOOL: AgentTool = {
  kind: 'cli',
  slug: 'github-cli',
  name: 'GitHub CLI',
  source: 'builtin',
  instructions:
    'Use gh for issues, pull requests and whether CI passed. Where the development container has it, it is signed in for this repository only: never run gh auth login. The logs of a CI job and changes to .github/workflows are out of reach there.',
  env: [],
}

/** What the agent types to run each tool, by slug. */
export const CLI_COMMANDS: Readonly<Record<string, string>> = { 'github-cli': 'gh' }

/** A Debian package at an exact version, checked against its SHA-256 before it is installed. */
export type CliInstall = {
  version: string
  deb: Record<'amd64' | 'arm64', { url: string; sha256: string }>
}

/** How the development container installs each tool, by slug. */
export const CLI_INSTALLS: Readonly<Record<string, CliInstall>> = {
  'github-cli': {
    version: '2.108.0',
    deb: {
      amd64: {
        url: 'https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_linux_amd64.deb',
        sha256: '76a64c047e63e296c7dc193ec56918dd852b6da8f1dbeeab5e60eb1faed01b7f',
      },
      arm64: {
        url: 'https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_linux_arm64.deb',
        sha256: 'dc79baf37de1cd59e48ea51176ab2e2f86822da14fc1f7aec7a9c5f6792843ac',
      },
    },
  },
}
