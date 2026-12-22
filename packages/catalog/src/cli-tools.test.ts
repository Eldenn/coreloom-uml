import { describe, expect, it } from 'vitest'
import { CLI_COMMANDS, CLI_INSTALLS, GITHUB_CLI_TOOL } from './cli-tools.ts'
import { agentToolSchema, BUILTIN_TOOLS } from './tools.ts'

const slugs = BUILTIN_TOOLS.filter((tool) => tool.kind === 'cli').map((tool) => tool.slug)

describe('command line tools', () => {
  it('are built in, valid, and each has a command and an install', () => {
    expect(BUILTIN_TOOLS).toContain(GITHUB_CLI_TOOL)
    expect(agentToolSchema.parse(GITHUB_CLI_TOOL)).toEqual(GITHUB_CLI_TOOL)
    expect(Object.keys(CLI_COMMANDS)).toEqual(slugs)
    expect(Object.keys(CLI_INSTALLS)).toEqual(slugs)
  })

  it('are installed from a pinned package with a checksum per architecture', () => {
    for (const { version, deb } of Object.values(CLI_INSTALLS)) {
      expect(version).toMatch(/^\d+\.\d+\.\d+$/)
      for (const [architecture, { url, sha256 }] of Object.entries(deb)) {
        expect(url).toMatch(/^https:\/\//)
        expect(url).toContain(`_${version}_linux_${architecture}.deb`)
        expect(sha256).toMatch(/^[0-9a-f]{64}$/)
      }
      expect(deb.amd64.sha256).not.toBe(deb.arm64.sha256)
    }
  })

  it('hold the checksums GitHub publishes for gh 2.108.0', () => {
    expect(CLI_INSTALLS['github-cli']).toMatchObject({
      version: '2.108.0',
      deb: {
        amd64: { sha256: '76a64c047e63e296c7dc193ec56918dd852b6da8f1dbeeab5e60eb1faed01b7f' },
        arm64: { sha256: 'dc79baf37de1cd59e48ea51176ab2e2f86822da14fc1f7aec7a9c5f6792843ac' },
      },
    })
  })
})
