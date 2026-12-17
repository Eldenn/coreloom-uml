import { describe, expect, it } from 'vitest'

import { agentTeam, MAIN, placeProblem, teamBlocker, teamChart, teamsLeft } from './team-chart'

type Config = Parameters<typeof teamChart>[0]
type Team = Config['teams'][number]

const role = (slug: string) => ({ slug, name: `The ${slug}` })
const team = (slug: string, lead: string | null, members: string[]): Team => ({
  slug,
  name: slug.toUpperCase(),
  lead,
  members,
  complete: lead !== null && members.length > 0,
})
const config = (slugs: string[], teams: Team[], head: string | null = null): Config => ({
  roles: slugs.map(role),
  teams,
  head,
})

const links = (chart: ReturnType<typeof teamChart>) =>
  chart.edges.map(({ from, to, kind }) => `${from} ${kind} ${to}`)

describe('the organisation chart', () => {
  it('puts the main session over the leads and the agents of no team, each lead over its members', () => {
    const chart = teamChart(
      config(
        ['boss', 'front', 'ui', 'back', 'sql', 'free'],
        [team('web', 'front', ['ui']), team('api', 'back', ['sql'])],
        'boss',
      ),
      'Main session',
    )
    expect(chart.agents).toEqual([
      { id: MAIN, name: 'Main session', role: 'The boss' },
      { id: 'front', name: 'The front', team: 'web' },
      { id: 'ui', name: 'The ui', team: 'web' },
      { id: 'back', name: 'The back', team: 'api' },
      { id: 'sql', name: 'The sql', team: 'api' },
      { id: 'free', name: 'The free' },
    ])
    expect(links(chart)).toEqual([
      `${MAIN} delegates front`,
      'front delegates ui',
      `${MAIN} delegates back`,
      'back delegates sql',
      `${MAIN} delegates free`,
    ])
    expect(chart.teams).toEqual([
      { id: 'web', name: 'WEB' },
      { id: 'api', name: 'API' },
    ])
  })

  it('hangs the members of a team without a lead from the main session', () => {
    const chart = teamChart(config(['ui'], [team('web', null, ['ui'])]), 'Main session')
    expect(chart.agents[0]).toEqual({ id: MAIN, name: 'Main session' })
    expect(links(chart)).toEqual([`${MAIN} delegates ui`])
  })

  it('tells an agent called main from the main session', () => {
    const chart = teamChart(config(['main'], []), 'Main session')
    expect(chart.agents.map((agent) => agent.id)).toEqual([MAIN, 'main'])
    expect(links(chart)).toEqual([`${MAIN} delegates main`])
  })
})

describe('making a team', () => {
  const web = team('web', 'front', ['ui'])

  it('needs two agents that are neither the head nor a lead, and room for a team', () => {
    expect(teamBlocker(config(['a', 'b'], []))).toBeNull()
    expect(teamBlocker(config(['a'], []))).toBe('agents')
    expect(teamBlocker(config(['a', 'b'], [], 'a'))).toBe('agents')
    expect(teamBlocker(config(['front', 'ui', 'a'], [web]))).toBeNull()
    expect(teamBlocker(config(['front', 'ui'], [web]))).toBe('agents')
    const ten = Array.from({ length: 10 }, (_, index) => team(`t${index}`, null, []))
    expect(teamBlocker(config(['a', 'b'], ten))).toBe('full')
  })

  it('takes a member of another team, never its lead nor the head', () => {
    const all = config(['front', 'ui', 'boss', 'free'], [web], 'boss')
    expect(placeProblem(all, 'front')).toBe('lead')
    expect(placeProblem(all, 'front', 'web')).toBeNull()
    expect(placeProblem(all, 'boss')).toBe('head')
    expect(placeProblem(all, 'ui')).toBeNull()
    expect(agentTeam(all.teams, 'ui')?.slug).toBe('web')
    expect(agentTeam(all.teams, 'free')).toBeUndefined()
  })

  it('says which teams its agents leave, and whether one becomes incomplete', () => {
    const { teams } = config([], [web, team('api', 'back', ['sql', 'ops'])])
    expect(teamsLeft(teams, ['ui', 'sql'])).toEqual([
      { name: 'WEB', incomplete: true },
      { name: 'API', incomplete: false },
    ])
    expect(teamsLeft(teams, ['ui'], 'web')).toEqual([])
  })
})
