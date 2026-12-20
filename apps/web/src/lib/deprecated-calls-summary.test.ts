import { describe, expect, it } from 'vitest'

import { type DeprecatedCall, deprecatedCallsSummary } from './deprecated-calls-summary'

const call = (surface: string, lastCalledAt: string, calls = 1): DeprecatedCall => ({
  surface,
  calls,
  lastCalledAt,
})

describe('deprecatedCallsSummary', () => {
  it('says nothing before any call', () => {
    expect(deprecatedCallsSummary([])).toEqual({ ci: null, agents: null })
  })

  it('keeps the latest call of CI and of the agents apart', () => {
    expect(
      deprecatedCallsSummary([
        call('conformance_route', '2026-12-18T10:00:00.000Z'),
        call('mcp_get_code_conformance', '2026-12-17T10:00:00.000Z'),
        call('mcp_list_undocumented_processes', '2026-12-19T10:00:00.000Z'),
      ]),
    ).toEqual({ ci: '2026-12-18T10:00:00.000Z', agents: '2026-12-19T10:00:00.000Z' })
  })

  it('ignores a surface it does not know and a row with no call', () => {
    expect(
      deprecatedCallsSummary([
        call('something_else', '2026-12-18T10:00:00.000Z'),
        call('conformance_route', '2026-12-18T10:00:00.000Z', 0),
      ]),
    ).toEqual({ ci: null, agents: null })
  })
})
