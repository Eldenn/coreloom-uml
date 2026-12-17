import { describe, expect, it } from 'vitest'
import type { Right, Role } from '../roles/role.ts'
import type { Team } from '../teams/team.ts'
import { placeOf, reach, teamLines } from './team.ts'

const agent = (slug: string, rights: Right[]): Role => ({
  slug,
  name: slug,
  description: `Does ${slug}.`,
  mission: 'Work.',
  rights,
  scope: [],
  forbidden: [],
  done: { commands: [], text: null },
  escalation: null,
  source: null,
  tools: null,
})
const lead = agent('lead', ['read'])
const dev = agent('dev', ['read', 'write', 'run-checks'])
const free = agent('free', ['read', 'network'])
const ceo = agent('ceo', ['read'])
const roles = [lead, dev, free, ceo]
const team: Team = {
  slug: 'team',
  name: 'Team',
  purpose: 'Builds',
  mode: 'together',
  lead: 'lead',
  members: ['dev'],
}
const organisation = { teams: [team], head: 'ceo' }
const place = (slug: string) => placeOf(slug, organisation, roles)

it('places each agent on the chart', () => {
  expect(place('lead')).toEqual({ kind: 'lead', team, below: [dev] })
  expect(place('dev')).toEqual({ kind: 'member', team, lead })
  expect(place('ceo')).toEqual({ kind: 'head', below: [lead, dev, free] })
  expect(place('free')).toBeNull()
})

it('reaches what the agents below may do', () => {
  expect(reach(lead, place('lead'))).toEqual(['read', 'write', 'run-checks'])
  expect(reach(ceo, place('ceo'))).toEqual(['read', 'write', 'run-checks', 'network'])
  expect(reach(dev, place('dev'))).toEqual(dev.rights)
})

describe('teamLines', () => {
  const parallel = (slug: string) =>
    placeOf(slug, { teams: [{ ...team, mode: 'parallel' }], head: null }, roles)
  const ORDER = '1. Ask each member whose field the task touches for advice.'
  const READ_ONLY = 'You may not change files yourself'
  const SHARED = 'Other members may be changing other files in this same folder.'

  it('tells a lead how its team works', () => {
    expect(teamLines(lead, place('lead'))).toContain('You lead the team **Team**: Builds.\n')
    expect(teamLines(lead, place('lead'))).toContain(ORDER)
    expect(teamLines(lead, parallel('lead'))).not.toContain(ORDER)
    expect(teamLines(lead, parallel('lead'))).toContain('parts that touch different files')
  })

  it('tells a lead started for itself to leave its team out', () => {
    for (const at of [place('lead'), parallel('lead')])
      expect(teamLines(lead, at)).toContain(
        'Told to work alone, start no member and skip the rest of this section.',
      )
    expect(teamLines(lead, place('lead'))).toMatchSnapshot()
  })

  it('tells a lead that may not write what to do instead', () => {
    expect(teamLines(lead, place('lead'))).toContain(READ_ONLY)
    expect(teamLines({ ...lead, rights: ['read', 'write'] }, place('lead'))).not.toContain(
      READ_ONLY,
    )
  })

  it('says how to wait for members in Claude Code only', () => {
    expect(teamLines(lead, place('lead'), { claudeCode: true })).toContain('`run_in_background`')
    expect(teamLines(lead, place('lead'))).not.toContain('run_in_background')
  })

  it('tells a member who leads it, and that others may be writing', () => {
    expect(teamLines(dev, place('dev'))).toBe(
      'You work in the team **Team**, led by `lead`. Start no other agent and no workflow. Hand your result back to the agent that started you, and your questions with it.',
    )
    expect(teamLines(dev, parallel('dev'))).toContain(SHARED)
  })

  it('says nothing to the others', () => {
    expect(teamLines(ceo, place('ceo'))).toBeNull()
    expect(teamLines(free, place('free'))).toBeNull()
  })
})
