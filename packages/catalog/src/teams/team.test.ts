import { describe, expect, it } from 'vitest'
import {
  type DraftTeam,
  draftTeamSchema,
  organisationProblem,
  parseOrganisation,
  sameTeam,
  TEAM_LIMITS,
  type Team,
  teamSchema,
} from './team.ts'

const team = (slug: string, lead: string, members: string[]): Team => ({
  slug,
  name: slug,
  purpose: 'Builds the product.',
  mode: 'parallel',
  lead,
  members,
})
const DEV = team('dev', 'architect', ['backend', 'frontend'])
const OPS = team('ops', 'sre', ['dba'])
const ROLES = ['architect', 'backend', 'frontend', 'sre', 'dba', 'ceo']

describe('teamSchema', () => {
  it('takes a lead and one to five members', () => {
    expect(teamSchema.parse(DEV)).toEqual(DEV)
  })

  it.each([
    ['no member', { members: [] }],
    ['six members', { members: ['a', 'b', 'c', 'd', 'e', 'f'] }],
    ['a member twice', { members: ['backend', 'backend'] }],
    ['the lead among the members', { members: ['architect', 'backend'] }],
    ['no lead', { lead: null }],
    ['a name of two lines', { name: 'Dev\n# Title' }],
    ['a blank purpose', { purpose: '  ' }],
    ['an unknown mode', { mode: 'chaos' }],
    ['an unknown key', { color: 'red' }],
    ['a slug that is no slug', { slug: '../dev' }],
  ])('refuses %s', (_, change) => {
    expect(teamSchema.safeParse({ ...DEV, ...change }).success).toBe(false)
  })

  it('leaves a draft without lead or member', () => {
    expect(draftTeamSchema.safeParse({ ...DEV, lead: null, members: [] }).success).toBe(true)
    expect(draftTeamSchema.safeParse({ ...DEV, members: ['architect'] }).success).toBe(false)
  })
})

describe('organisationProblem', () => {
  const problem = (teams: DraftTeam[], head: string | null = null) =>
    organisationProblem({ teams, head }, ROLES)

  it('lets teams that share nothing stand, finished or not', () => {
    expect(problem([DEV, OPS, { ...team('new', '', []), lead: null }], 'ceo')).toBeNull()
  })

  it('names what does not hold together', () => {
    expect(problem([DEV, { ...OPS, slug: 'dev' }])).toBe('Two teams have the same slug: dev')
    expect(problem([DEV, { ...OPS, members: ['backend'] }])).toBe(
      'An agent is in two teams: backend',
    )
    expect(problem([team('dev', 'architect', ['ghost'])])).toBe('No such agent: ghost')
    expect(problem([DEV], 'ghost')).toBe('No such agent: ghost')
    expect(problem([DEV], 'backend')).toBe(
      'The agent whose role the main session takes is in a team: backend',
    )
    const many = Array.from({ length: TEAM_LIMITS.perConfig + 1 }, (_, index) => ({
      ...team(`t-${index}`, '', []),
      lead: null,
    }))
    expect(problem(many)).toBe('There are more than 10 teams')
  })
})

describe('parseOrganisation', () => {
  const kept = (teams: unknown[], head: string | null = null) => {
    const parsed = parseOrganisation({ teams, head }, ROLES)
    return [parsed.teams.map((item) => item.slug), parsed.head]
  }

  it('keeps what holds together, in order', () => {
    expect(kept([DEV, OPS], 'ceo')).toEqual([['dev', 'ops'], 'ceo'])
  })

  it('leaves out what does not', () => {
    expect(kept([DEV, { ...OPS, members: ['backend'] }])).toEqual([['dev'], null])
    expect(kept([DEV, { ...OPS, slug: 'dev' }])).toEqual([['dev'], null])
    expect(kept([{ ...DEV, lead: null }, OPS])).toEqual([['ops'], null])
    expect(kept([DEV, OPS], 'sre')).toEqual([['dev'], 'sre'])
    expect(kept([team('dev', 'architect', ['ghost'])], 'ghost')).toEqual([[], null])
  })

  it('takes no agent for a team that is left out', () => {
    expect(kept([team('bad', 'architect', ['ghost']), DEV])).toEqual([['dev'], null])
  })
})

it('compares teams whatever the order of their members', () => {
  expect(sameTeam(DEV, { ...DEV, members: ['frontend', 'backend'] })).toBe(true)
  expect(sameTeam(DEV, { ...DEV, members: ['backend'] })).toBe(false)
  expect(sameTeam(DEV, { ...DEV, purpose: 'Else.' })).toBe(false)
})
