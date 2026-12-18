import { describe, expect, it } from 'vitest'
import { buildArchitectureGraph } from './code-graph-levels.ts'
import { structureFingerprint, TEXT_SUBJECT_LIMITS, textSubjects } from './code-graph-subjects.ts'
import { type CodeMap, routeKey } from './code-map.ts'
import { coreloomMap } from './test-fixtures.ts'

const map = coreloomMap()
const subjects = textSubjects(buildArchitectureGraph(map))
const CODE_MAPS = 'domain:apps/api/app/code-maps'
const POST_MAP = 'route:apps/api POST /projects/:id/code-maps'

/** The fixture map with one more route served by the code maps controller. */
function withOneMoreRoute(): CodeMap {
  const route = routeKey('GET', '/code-maps/:id/extra', 'apps/api')
  const controller =
    'apps/api/app/code-maps/controllers/code-maps-controller.ts#CodeMapsController.show'
  const nodes: CodeMap['nodes'] = [
    ...map.nodes,
    {
      key: route,
      name: 'GET /code-maps/:id/extra',
      path: 'apps/api/start/routes.ts',
      line: 1,
      kind: 'route',
      route: { method: 'GET', path: '/code-maps/:id/extra' },
    },
  ]
  const edges: CodeMap['edges'] = [
    ...map.edges,
    { from: controller, to: route, kind: 'serves', confidence: 'extracted' },
  ]
  return {
    header: { ...map.header, nodeCount: nodes.length, edgeCount: edges.length },
    nodes,
    edges,
  }
}

describe('textSubjects', () => {
  it('lists every module and process of the graph, sorted by key', () => {
    const graph = buildArchitectureGraph(map)
    expect(subjects.modules.map((subject) => subject.key)).toEqual(
      graph.nodes
        .filter((node) => node.kind === 'domain' || node.kind === 'module')
        .map((node) => node.key)
        .sort(),
    )
    expect(subjects.processes).toHaveLength(graph.processes.length)
  })

  it('describes a module by its structure: routes, entities, neighbours', () => {
    const module = subjects.modules.find((subject) => subject.key === CODE_MAPS)
    expect(module?.name).toBe('code-maps')
    expect(module?.processes).toContainEqual({
      name: 'POST /projects/:id/code-maps',
      route: 'POST /projects/:id/code-maps',
    })
    expect(module?.entities.map((entity) => entity.name)).toContain('code_maps')
    expect(module?.dependsOn).toContain('projects')
    expect(module?.reaches).toContain('Object storage')
  })

  it('describes a process by its route, its module and its calls, within the bounds', () => {
    const process = subjects.processes.find((subject) => subject.key === POST_MAP)
    expect(process?.route).toBe('POST /projects/:id/code-maps')
    expect(process?.module).toBe('code-maps')
    expect(process?.steps[0]?.name).toBe('CodeMapsController.store')
    for (const subject of subjects.processes) {
      expect(subject.steps.length).toBeLessThanOrEqual(TEXT_SUBJECT_LIMITS.steps)
      expect(subject.steps.every((step) => step.depth <= TEXT_SUBJECT_LIMITS.depth)).toBe(true)
    }
  })

  it('holds no line number, so moving code does not make a text stale', () => {
    expect(JSON.stringify(subjects)).not.toMatch(/"line":/)
  })

  it('gives the same fingerprints when only the line and the contentHash of symbols change', () => {
    const moved: CodeMap = {
      ...map,
      nodes: map.nodes.map((node) =>
        node.contentHash === undefined
          ? node
          : { ...node, line: (node.line ?? 1) + 7, contentHash: 'f'.repeat(64) },
      ),
    }
    expect(
      moved.nodes.filter((node) => node.contentHash === 'f'.repeat(64)).length,
    ).toBeGreaterThan(100)
    expect(textSubjects(buildArchitectureGraph(moved))).toEqual(subjects)
  })

  it('gives the same fingerprints for the same graph, and changes only the module touched', () => {
    expect(textSubjects(buildArchitectureGraph(map))).toEqual(subjects)
    const changed = textSubjects(buildArchitectureGraph(withOneMoreRoute()))
    const before = new Map(subjects.modules.map((subject) => [subject.key, subject.fingerprint]))
    const differing = changed.modules
      .filter((subject) => before.get(subject.key) !== subject.fingerprint)
      .map((subject) => subject.key)
    expect(differing).toEqual([CODE_MAPS])
    const processesBefore = new Map(subjects.processes.map((s) => [s.key, s.fingerprint]))
    expect(
      changed.processes
        .filter((subject) => processesBefore.get(subject.key) !== subject.fingerprint)
        .map((subject) => subject.key),
    ).toEqual(['route:apps/api GET /code-maps/:id/extra'])
  })
})

describe('structureFingerprint', () => {
  it('is 16 hex characters, stable, and differs for a different structure', () => {
    const a = structureFingerprint({ name: 'orders', processes: ['POST /orders'] })
    expect(a).toMatch(/^[0-9a-f]{16}$/)
    expect(structureFingerprint({ name: 'orders', processes: ['POST /orders'] })).toBe(a)
    expect(structureFingerprint({ name: 'orders', processes: ['GET /orders'] })).not.toBe(a)
  })
})
