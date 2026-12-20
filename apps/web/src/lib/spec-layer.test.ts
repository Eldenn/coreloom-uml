import { describe, expect, it } from 'vitest'

import {
  ancestorKeys,
  coverageStatus,
  decorateNodes,
  evidenceInPanel,
  FOCUS_HOLDS,
  FOCUS_IN,
  isLinkableKind,
  type LayerLink,
  type LayerNode,
  type LayerVerdict,
  nodeStatus,
  placeLink,
  placementIndex,
  requirementCoverage,
  requirementFocus,
  specLayer,
  worstState,
} from './spec-layer'

const API = 'app:apps/api'
const PROJECTS = 'domain:apps/api/app/projects'
const AUTH = 'domain:apps/api/app/auth'
const STORE = 'route:apps/api POST /projects'
const TABLE = 'table:apps/api projects'
const WEB = 'app:apps/web'
const LIB = 'apps/web/src/lib/'

const NODES: LayerNode[] = [
  { key: API, folder: 'apps/api/' },
  { key: PROJECTS, parent: API, folder: 'apps/api/app/projects/' },
  { key: AUTH, parent: API, folder: 'apps/api/app/auth/' },
  { key: STORE, parent: PROJECTS },
  { key: TABLE, parent: PROJECTS },
  { key: WEB, folder: 'apps/web/' },
  { key: LIB, parent: WEB, folder: LIB },
  { key: 'system:postgres' },
]

function link(
  requirementId: number,
  codeKey: string,
  path: string | null,
  options: Partial<LayerLink> = {},
): LayerLink {
  return {
    requirementId,
    codeKey,
    state: 'confirmed',
    orphaned: false,
    node: path === null ? null : { path },
    ...options,
  }
}

function verdict(
  requirementId: number,
  value: LayerVerdict['verdict'],
  options: Partial<LayerVerdict> = {},
): LayerVerdict {
  return { requirementId, verdict: value, stale: false, resolution: 'open', ...options }
}

describe('worstState', () => {
  it('orders not_met, partial, stale, undecidable, unjudged, met', () => {
    expect(worstState(['met', 'not_met'])).toBe('not_met')
    expect(worstState(['met', 'partial', 'stale'])).toBe('partial')
    expect(worstState(['undecidable', 'stale'])).toBe('stale')
    expect(worstState(['met', 'unjudged'])).toBe('unjudged')
    expect(worstState(['met', 'undecidable'])).toBe('undecidable')
    expect(worstState([])).toBeUndefined()
  })
})

describe('requirementCoverage', () => {
  const linked = [link(1, STORE, 'apps/api/app/projects/controllers/projects-controller.ts')]

  it('is uncovered without a confirmed link to a node of the newest map', () => {
    expect(requirementCoverage([], undefined)).toBe('uncovered')
    expect(requirementCoverage([link(1, STORE, 'a.ts', { state: 'proposed' })], undefined)).toBe(
      'uncovered',
    )
    expect(requirementCoverage([link(1, STORE, null, { orphaned: true })], undefined)).toBe(
      'uncovered',
    )
  })

  it('is unjudged with links and no verdict, or a verdict the owner dismissed', () => {
    expect(requirementCoverage(linked, undefined)).toBe('unjudged')
    expect(requirementCoverage(linked, verdict(1, 'not_met', { resolution: 'dismissed' }))).toBe(
      'unjudged',
    )
  })

  it('is stale whatever the stale verdict said, else the verdict', () => {
    expect(requirementCoverage(linked, verdict(1, 'met', { stale: true }))).toBe('stale')
    expect(requirementCoverage(linked, verdict(1, 'not_met', { stale: true }))).toBe('stale')
    expect(requirementCoverage(linked, verdict(1, 'partial'))).toBe('partial')
    expect(requirementCoverage(linked, verdict(1, 'met', { resolution: 'done' }))).toBe('met')
  })
})

describe('placeLink', () => {
  const index = placementIndex(NODES)

  it('sits on the node of its key when the graph draws it', () => {
    expect(placeLink({ codeKey: STORE, node: { path: 'x.ts' } }, index)).toEqual({
      key: STORE,
      exact: true,
    })
    expect(placeLink({ codeKey: LIB, node: { path: LIB } }, index)).toEqual({
      key: LIB,
      exact: true,
    })
  })

  it('else sits on the deepest drawn folder holding its file', () => {
    expect(
      placeLink(
        {
          codeKey: 'apps/api/app/projects/services/project-writes.ts#createProject',
          node: { path: 'apps/api/app/projects/services/project-writes.ts' },
        },
        index,
      ),
    ).toEqual({ key: PROJECTS, exact: false })
    expect(
      placeLink(
        {
          codeKey: 'apps/api/app/shared/assert-owner.ts#assertOwner',
          node: { path: 'apps/api/app/shared/assert-owner.ts' },
        },
        index,
      ),
    ).toEqual({ key: API, exact: false })
  })

  it('is nowhere outside every drawn folder, or without a path', () => {
    expect(placeLink({ codeKey: 'packages/x.ts#y', node: { path: 'packages/x.ts' } }, index)).toBe(
      null,
    )
    expect(placeLink({ codeKey: 'gone', node: null }, index)).toBe(null)
    // A folder name is matched whole: `apps/api-x/` is not inside `apps/api/`.
    expect(placeLink({ codeKey: 'k', node: { path: 'apps/api-x/a.ts' } }, index)).toBe(null)
  })
})

describe('ancestorKeys', () => {
  it('walks up the groups, nearest first, and cuts a cycle', () => {
    expect(ancestorKeys(placementIndex(NODES), STORE)).toEqual([PROJECTS, API])
    const cyclic = placementIndex([
      { key: 'a', parent: 'b' },
      { key: 'b', parent: 'a' },
    ])
    expect(ancestorKeys(cyclic, 'a')).toEqual(['b'])
  })
})

describe('specLayer', () => {
  it('shows not_met on a node touched by a not_met and a met requirement', () => {
    const layer = specLayer(NODES, [
      { id: 1, coverage: 'met', links: [link(1, STORE, null)] },
      { id: 2, coverage: 'not_met', links: [link(2, STORE, null)] },
    ])
    expect(layer.nodes.get(STORE)).toEqual({ state: 'not_met', direct: [1, 2], inside: [] })
  })

  it('carries the worst state up to every group above, and leaves the rest uncovered', () => {
    const layer = specLayer(NODES, [
      { id: 1, coverage: 'met', links: [link(1, TABLE, null)] },
      { id: 2, coverage: 'partial', links: [link(2, STORE, null)] },
      { id: 3, coverage: 'stale', links: [link(3, PROJECTS, null)] },
    ])
    expect(layer.nodes.get(TABLE)?.state).toBe('met')
    expect(layer.nodes.get(PROJECTS)).toEqual({ state: 'partial', direct: [3], inside: [1, 2] })
    expect(layer.nodes.get(API)).toEqual({ state: 'partial', direct: [], inside: [1, 2, 3] })
    for (const key of [AUTH, WEB, LIB, 'system:postgres'])
      expect(layer.nodes.get(key)).toEqual({ state: 'uncovered', direct: [], inside: [] })
  })

  it('places only confirmed links of the newest map, and counts those it cannot place', () => {
    const layer = specLayer(NODES, [
      {
        id: 1,
        coverage: 'not_met',
        links: [
          link(1, AUTH, null, { state: 'proposed' }),
          link(1, LIB, null, { state: 'dismissed' }),
          link(1, 'gone', null, { orphaned: true }),
          link(1, 'packages/x.ts#y', 'packages/x.ts'),
          link(1, STORE, null),
        ],
      },
      // A requirement without a counted link places nothing.
      { id: 2, coverage: 'uncovered', links: [link(2, AUTH, null, { state: 'proposed' })] },
    ])
    expect(layer.placed.get(1)).toEqual([{ key: STORE, exact: true }])
    expect(layer.unplaced.get(1)).toBe(1)
    expect(layer.placed.has(2)).toBe(false)
    expect(layer.nodes.get(AUTH)?.state).toBe('uncovered')
  })

  it('places two links on one folder once, exact first', () => {
    const layer = specLayer(NODES, [
      {
        id: 1,
        coverage: 'met',
        links: [
          link(1, 'apps/api/app/projects/a.ts#a', 'apps/api/app/projects/a.ts'),
          link(1, PROJECTS, null),
        ],
      },
    ])
    expect(layer.placed.get(1)).toEqual([{ key: PROJECTS, exact: true }])
  })
})

describe('requirementFocus', () => {
  it('names the targets, the groups above them, what to open, and a path between two', () => {
    const layer = specLayer(NODES, [
      {
        id: 1,
        coverage: 'met',
        links: [link(1, TABLE, null), link(1, 'apps/web/src/lib/x.ts#x', 'apps/web/src/lib/x.ts')],
      },
    ])
    expect(requirementFocus(NODES, layer, 1)).toEqual({
      targets: [LIB, TABLE],
      holders: [API, PROJECTS, WEB].sort(),
      toOpen: [LIB],
      path: [LIB, TABLE],
    })
  })

  it('lights no path for one target or more than two', () => {
    const layer = specLayer(NODES, [
      { id: 1, coverage: 'met', links: [link(1, TABLE, null)] },
      {
        id: 2,
        coverage: 'met',
        links: [link(2, TABLE, null), link(2, STORE, null), link(2, LIB, null)],
      },
    ])
    expect(requirementFocus(NODES, layer, 1).path).toBeNull()
    expect(requirementFocus(NODES, layer, 2).path).toBeNull()
    expect(requirementFocus(NODES, layer, 3).targets).toEqual([])
  })
})

describe('nodeStatus', () => {
  const layer = specLayer(NODES, [{ id: 1, coverage: 'not_met', links: [link(1, TABLE, null)] }])

  it('is the coverage on the whole graph', () => {
    expect(nodeStatus(TABLE, layer, null)).toBe(coverageStatus('not_met'))
    expect(nodeStatus(AUTH, layer, null)).toBe(coverageStatus('uncovered'))
  })

  it('is in, holds or nothing while a requirement is selected', () => {
    const focus = { targets: new Set([TABLE]), holders: new Set([PROJECTS, API]) }
    expect(nodeStatus(TABLE, layer, focus)).toBe(FOCUS_IN)
    expect(nodeStatus(API, layer, focus)).toBe(FOCUS_HOLDS)
    expect(nodeStatus(AUTH, layer, focus)).toBeUndefined()
  })
})

describe('decorateNodes', () => {
  const nodes = [
    { key: API, label: 'api', kind: 'app' },
    { key: PROJECTS, label: 'projects', kind: 'domain', parent: API, badge: 'old', status: 'x' },
    { key: AUTH, label: 'auth', kind: 'domain', parent: API },
  ]
  const layer = specLayer(NODES, [{ id: 1, coverage: 'partial', links: [link(1, PROJECTS, null)] }])
  const badge = (state: string) => `badge:${state}`

  it('gives every node its state on the whole graph, with no badge', () => {
    expect(decorateNodes(nodes, layer, null, badge)).toEqual([
      { key: API, label: 'api', kind: 'app', status: 'spec:partial' },
      { key: PROJECTS, label: 'projects', kind: 'domain', parent: API, status: 'spec:partial' },
      { key: AUTH, label: 'auth', kind: 'domain', parent: API, status: 'spec:uncovered' },
    ])
  })

  it('marks the selection and keeps the worst verdict as a badge on what is touched', () => {
    const focus = { targets: new Set([PROJECTS]), holders: new Set([API]) }
    expect(decorateNodes(nodes, layer, focus, badge)).toEqual([
      { key: API, label: 'api', kind: 'app', status: FOCUS_HOLDS, badge: 'badge:partial' },
      {
        key: PROJECTS,
        label: 'projects',
        kind: 'domain',
        parent: API,
        status: FOCUS_IN,
        badge: 'badge:partial',
      },
      { key: AUTH, label: 'auth', kind: 'domain', parent: API },
    ])
  })
})

describe('isLinkableKind and evidenceInPanel', () => {
  it('links modules, entities and processes only', () => {
    for (const kind of ['domain', 'module', 'entity', 'route', 'job', 'command', 'handler'])
      expect(isLinkableKind(kind)).toBe(true)
    for (const kind of ['app', 'library', 'worker', 'store', 'external'])
      expect(isLinkableKind(kind)).toBe(false)
  })

  it('opens evidence in the code panel only at the shown map’s commit', () => {
    expect(evidenceInPanel('ABCDEF1', 'abcdef1')).toBe('panel')
    expect(evidenceInPanel('abcdef1', '1234567')).toBe('other_commit')
    expect(evidenceInPanel('abcdef1', null)).toBe('no_commit')
  })
})
