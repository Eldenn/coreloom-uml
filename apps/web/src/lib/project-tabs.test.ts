import { describe, expect, it } from 'vitest'

import { PROJECT_TABS, tabShown, visibleTab } from '@/lib/project-tabs'

const OFF = {
  codeMaps: false,
  designRecords: false,
  architectureModel: false,
  architectureAgents: false,
}
const ON = {
  codeMaps: true,
  designRecords: true,
  architectureModel: true,
  architectureAgents: true,
}

describe('visibleTab', () => {
  it('shows every tab while every flag is on', () => {
    for (const tab of PROJECT_TABS) expect(visibleTab(tab, ON)).toBe(tab)
  })

  it('falls back to the architectures for a tab whose flag is off', () => {
    expect(visibleTab('code', OFF)).toBe('architectures')
    expect(visibleTab('design', OFF)).toBe('architectures')
    expect(visibleTab('model', OFF)).toBe('architectures')
    expect(visibleTab('settings', OFF)).toBe('architectures')
  })

  it('keeps the tabs behind no flag', () => {
    expect(visibleTab('architectures', OFF)).toBe('architectures')
    expect(visibleTab('agents', OFF)).toBe('agents')
  })

  it('reads only the flag of the tab asked for', () => {
    const modelOnly = { ...OFF, architectureModel: true }
    expect(visibleTab('model', modelOnly)).toBe('model')
    expect(visibleTab('design', modelOnly)).toBe('architectures')
    expect(tabShown('model', { ...ON, architectureModel: false })).toBe(false)

    const agentsOnly = { ...OFF, architectureAgents: true }
    expect(visibleTab('settings', agentsOnly)).toBe('settings')
    expect(visibleTab('model', agentsOnly)).toBe('architectures')
    expect(tabShown('settings', { ...ON, architectureAgents: false })).toBe(false)
  })
})
