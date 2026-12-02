import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  AGENCY_AGENTS_COMMIT,
  isOwnPreset,
  OWN_PRESETS,
  presetRole,
  READ_ONLY_PRESETS,
  ROLE_LIST_MAX,
  ROLE_PRESETS,
  roleSchema,
} from '../../index.ts'
import { blockMarkdown } from '../../render/markdown.ts'
import { AGENCY_AGENTS_FILE_COUNT } from './agency-agents.ts'

describe('role presets', () => {
  it('vendors every agent of every division', () => {
    expect(ROLE_PRESETS.length).toBeGreaterThan(0)
    expect(ROLE_PRESETS.length).toBe(AGENCY_AGENTS_FILE_COUNT + OWN_PRESETS.length)
    const slugs = ROLE_PRESETS.map((preset) => preset.slug)
    expect(slugs).toEqual([...new Set(slugs)].sort())
  })

  it('turns every preset into a valid role', () => {
    for (const preset of ROLE_PRESETS) {
      const role = presetRole(preset, ['pnpm test'])
      expect(roleSchema.parse(role), preset.slug).toEqual(role)
      expect(role.source).toEqual(
        isOwnPreset(preset.slug) ? null : { preset: preset.slug, commit: AGENCY_AGENTS_COMMIT },
      )
      expect(role.done.commands).toEqual(['pnpm test'])
    }
  })

  it('renders every example of a mission as written', () => {
    // The presets write tags only as code, where an escaping backslash would show. Two write a
    // `<` in prose (`<WACC`, `<URLs>`), where the escape reads as the character itself.
    const prose = new Set(['chief-financial-officer', 'marketing-multi-platform-publisher'])
    for (const preset of ROLE_PRESETS) {
      if (prose.has(preset.slug)) continue
      expect(blockMarkdown(preset.mission), preset.slug).not.toContain('\\<')
    }
  })

  it('lets a read-only preset read and run checks, and the others write and commit', () => {
    for (const preset of ROLE_PRESETS) {
      expect(presetRole(preset, []).rights, preset.slug).toEqual(
        READ_ONLY_PRESETS.has(preset.slug)
          ? ['read', 'run-checks']
          : ['read', 'write', 'run-checks', 'shell', 'commit'],
      )
    }
  })

  it('keeps at most the allowed number of checks', () => {
    const checks = Array.from({ length: ROLE_LIST_MAX + 5 }, (_, index) => `check ${index}`)
    const [preset] = ROLE_PRESETS
    if (!preset) throw new Error('No preset')
    const role = presetRole(preset, checks)
    expect(role.done.commands).toEqual(checks.slice(0, ROLE_LIST_MAX))
    expect(roleSchema.safeParse(role).success).toBe(true)
  })

  it('names only known presets as read-only', () => {
    const slugs = new Set(ROLE_PRESETS.map((preset) => preset.slug))
    for (const slug of READ_ONLY_PRESETS) expect(slugs.has(slug), slug).toBe(true)
    for (const slug of [
      'code-reviewer',
      'software-architect',
      'codebase-onboarding-engineer',
      'multi-agent-systems-architect',
    ]) {
      expect(READ_ONLY_PRESETS.has(slug), slug).toBe(true)
    }
  })

  it('lets the backend architect implement what it designs', () => {
    // Its mission builds the schemas, APIs and pipelines it designs, unlike the software architect.
    expect(READ_ONLY_PRESETS.has('backend-architect')).toBe(false)
    const preset = ROLE_PRESETS.find((candidate) => candidate.slug === 'backend-architect')
    if (!preset) throw new Error('No backend-architect preset')
    expect(presetRole(preset, []).rights).toEqual([
      'read',
      'write',
      'run-checks',
      'shell',
      'commit',
    ])
  })

  it('adds our own CEO, read-only and without a source', () => {
    const preset = ROLE_PRESETS.find((candidate) => candidate.slug === 'ceo')
    if (!preset) throw new Error('No ceo preset')
    const role = presetRole(preset, [])
    expect(role.rights).toEqual(['read', 'run-checks'])
    expect(role.source).toBeNull()
  })

  it('pins a full commit', () => {
    expect(AGENCY_AGENTS_COMMIT).toMatch(/^[0-9a-f]{40}$/)
  })

  it('keeps the licence', () => {
    const licence = readFileSync(new URL('./LICENSE-agency-agents', import.meta.url), 'utf8')
    expect(licence).toContain('MIT License')
    expect(licence).toContain('Copyright')
  })
})
