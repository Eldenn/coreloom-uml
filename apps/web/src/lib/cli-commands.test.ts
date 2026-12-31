import { describe, expect, it } from 'vitest'

import {
  agentConfigCommands,
  CLI,
  codeMapCommands,
  connectCommands,
  skillCommands,
} from '@/lib/cli-commands'

const API = 'https://uml.example.com/api'

describe('CLI commands', () => {
  it('names the conventions and the instance, and the tools only when attached', () => {
    const plain = agentConfigCommands(API, 12, { tools: false })
    expect(plain.find((c) => c.key === 'pullConfig')?.command).toBe(
      `${CLI} pull --api-url ${API} --config 12`,
    )
    expect(plain.map((c) => c.key)).not.toContain('setSecretsKey')
    const withTools = agentConfigCommands(API, 12, { tools: true }).map((c) => c.key)
    expect(withTools).toContain('setSecretsKey')
    expect(withTools).toContain('statusEnv')
  })

  it('names the project whose files are shown, since several may follow the conventions', () => {
    const commands = agentConfigCommands(API, 12, { tools: false, projectId: 7 })
    const pulls = commands.filter((c) => c.key === 'pullConfig' || c.key === 'ciPull')
    expect(pulls).toHaveLength(2)
    for (const { command } of pulls) {
      expect(command).toContain('--project 7')
      expect(command).not.toContain('--config')
    }
  })

  it('builds the project, skill and connection commands', () => {
    const requirements = codeMapCommands(API, 7, { requirements: true }).map((c) => c.command)
    expect(requirements).toContain(`${CLI} check --requirements --api-url ${API} --project 7`)
    // The deprecated check is never offered beside its replacement, and stays without it.
    expect(requirements.some((command) => command.includes('--conformance'))).toBe(false)
    expect(codeMapCommands(API, 7, { requirements: false }).map((c) => c.command)).toContain(
      `${CLI} check --conformance --api-url ${API} --project 7`,
    )
    expect(skillCommands(API, 'c4-docs')[0]?.command).toMatch(/skills add c4-docs --api-url /)
    expect(connectCommands(API, { secrets: true }).at(-1)?.key).toBe('setSecretsKey')
  })

  it('names the instance to check: a CI key must not go to the address the manifest holds', () => {
    const commands = agentConfigCommands(API, 12, { tools: false })
    expect(commands.find((c) => c.key === 'check')?.command).toBe(`${CLI} check --api-url ${API}`)
  })

  it('never puts a key in a command line', () => {
    const all = [
      ...agentConfigCommands(API, 1, { tools: true }),
      ...codeMapCommands(API, 1, { requirements: true }),
      ...codeMapCommands(API, 1, { requirements: false }),
      ...connectCommands(API, { secrets: true }),
    ]
    for (const { command } of all) expect(command).not.toMatch(/clu_|API_KEY=/)
  })
})
