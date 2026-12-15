import { describe, expect, it } from 'vitest'
import { mcpRecommendation } from './mcp.ts'

describe('mcpRecommendation', () => {
  it('names the tools to read and to propose, and the key abilities they need', () => {
    const { body } = mcpRecommendation('Add it.', 'json', '{}')
    for (const tool of [
      'get_code_conformance',
      'list_undocumented_processes',
      'propose_architecture_change',
      'list_architecture_proposals',
    ]) {
      expect(body).toContain(`\`${tool}\``)
    }
    expect(body).toContain('with the `read` ability on your account page (add `write`')
    expect(body.endsWith('Add it.\n\n```json\n{}\n```')).toBe(true)
  })
})
