import { describe, expect, it } from 'vitest'
import { checkMode } from '../src/check-mode.ts'
import { printable } from '../src/printable.ts'

describe('checkMode', () => {
  it('picks the check from --requirements, --conformance or neither', () => {
    expect(checkMode({ requirements: true, project: '7', 'fail-on': 'partial' })).toBe(
      'requirements',
    )
    expect(
      checkMode({ requirements: true, 'fail-on-undecidable': true, 'require-current': true }),
    ).toBe('requirements')
    expect(checkMode({ conformance: true, map: '3', 'fail-on': 'warning' })).toBe('conformance')
    expect(checkMode({ conformance: true, push: true, graph: 'graph.json' })).toBe('conformance')
    expect(checkMode({})).toBe('blocks')
  })

  it('refuses --requirements with --conformance, --map or --push', () => {
    expect(() => checkMode({ requirements: true, conformance: true })).toThrow(
      'Pass either --requirements or --conformance, not both.',
    )
    expect(() => checkMode({ requirements: true, map: '3' })).toThrow(
      '--map is only read with --conformance.',
    )
    expect(() => checkMode({ requirements: true, push: true })).toThrow(
      '--push is only read with --conformance.',
    )
  })

  it('refuses the gate options of --requirements without it', () => {
    expect(() => checkMode({ 'require-current': true })).toThrow(
      '--require-current is only read with --requirements.',
    )
    expect(() => checkMode({ conformance: true, 'fail-on-undecidable': true })).toThrow(
      '--fail-on-undecidable is only read with --requirements.',
    )
  })

  it('refuses the options of either check on the managed blocks’ check', () => {
    expect(() => checkMode({ project: '7' })).toThrow(
      '--project is only read with --requirements or --conformance.',
    )
    expect(() => checkMode({ push: true })).toThrow(
      '--push is only read with --requirements or --conformance.',
    )
  })
})

describe('printable', () => {
  it('turns control, format and separator characters into spaces', () => {
    expect(printable('a\u001b[2Jb')).toBe('a [2Jb')
    expect(printable('one\u2028two\u2029three\nfour')).toBe('one two three four')
    expect(printable('\u202eevil\u200b')).toBe(' evil ')
  })
})
