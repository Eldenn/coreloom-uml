import type { UmlSpec } from '@coreloom-uml/uml'
import { describe, expect, it } from 'vitest'
import { buildArchitectureGraph } from './code-graph-levels.ts'
import {
  appKey,
  type CodeEdge,
  type CodeMap,
  type CodeNode,
  columnKey,
  domainKey,
  externalKey,
  parseCodeMap,
  routeKey,
  tableKey,
} from './code-map.ts'
import { describeMatchFinding, diagramElementNames, MATCH_FINDING_LEVELS } from './conformance.ts'
import { detectEntryPoints } from './entry-points.ts'
import { findUncoveredFlows, flowSlice, processSlice } from './flows.ts'
import { matchDiagram } from './match.ts'
import { outlineCodeMap } from './outline.ts'
import { codeSlice } from './slice.ts'
import { structureSlice } from './structure.ts'
import { summarizeCodeMap } from './summary.ts'
import { fixtureMap } from './test-fixtures.ts'

const APP = 'apps/api/app'
const PROJECTS = `${APP}/projects`
const CONTROLLER = `${PROJECTS}/controllers/projects-controller.ts`
const SHOW = `${CONTROLLER}#ProjectsController.show`
const OWNER = `${APP}/shared/authorization/assert-owner.ts`
const JOB = `${APP}/jobs/refresh-skills_job.ts#RefreshSkillsJob`

/** This repository's fixture, plus what an extractor of version 2 would add to it. */
function withFrameworkFacts(map: CodeMap): CodeMap {
  const route = routeKey('GET', '/projects/:id', 'apps/api')
  const table = tableKey('projects', 'apps/api')
  const column = columnKey('projects', 'name', 'apps/api')
  const nodes: CodeNode[] = [
    {
      key: route,
      name: 'GET /projects/:id',
      kind: 'route',
      path: 'apps/api/start/routes.ts',
      line: 97,
      route: { method: 'GET', path: '/projects/:id' },
    },
    { key: table, name: 'projects', kind: 'table' },
    { key: column, name: 'name', kind: 'column', column: { type: 'string', nullable: false } },
    { key: domainKey(PROJECTS), name: 'projects', kind: 'domain', path: PROJECTS },
    { key: appKey('apps/api'), name: 'api', kind: 'app', path: 'apps/api' },
    { key: appKey(''), name: 'repository', kind: 'app' },
    { key: externalKey('api.github.com'), name: 'api.github.com', kind: 'external' },
  ]
  const edges: CodeEdge[] = [
    { from: SHOW, to: route, kind: 'serves', confidence: 'extracted' },
    { from: SHOW, to: table, kind: 'reads', confidence: 'inferred' },
    { from: CONTROLLER, to: table, kind: 'writes', confidence: 'extracted' },
    { from: SHOW, to: column, kind: 'reads', confidence: 'extracted' },
    { from: table, to: column, kind: 'contains', confidence: 'extracted' },
    { from: domainKey(PROJECTS), to: CONTROLLER, kind: 'contains', confidence: 'extracted' },
    {
      from: appKey('apps/api'),
      to: domainKey(PROJECTS),
      kind: 'contains',
      confidence: 'extracted',
    },
    { from: `${OWNER}#assertOwner`, to: SHOW, kind: 'guards', confidence: 'extracted' },
    { from: SHOW, to: JOB, kind: 'dispatches', confidence: 'extracted' },
    // A call out of the repository: flows may reach the outside service, never past it.
    { from: SHOW, to: externalKey('api.github.com'), kind: 'calls', confidence: 'inferred' },
  ]
  const result = parseCodeMap({
    header: {
      ...map.header,
      nodeCount: map.nodes.length + nodes.length,
      edgeCount: map.edges.length + edges.length,
    },
    // A guard is the symbol's own node: the function `assertOwner` read as a guard.
    nodes: [
      ...map.nodes.map(
        (node): CodeNode =>
          node.key === `${OWNER}#assertOwner`
            ? { ...node, kind: 'guard', contentHash: 'f'.repeat(64) }
            : node,
      ),
      ...nodes,
    ],
    edges: [...map.edges, ...edges],
  })
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return result.map
}

describe('a map of version 1', () => {
  it('read a map of version 1 the same once parseCodeMap upgraded it', () => {
    // A map as stored before version 2, read directly (as the readers did) and through parse.
    const current = fixtureMap('adonis')
    const v1 = JSON.parse(JSON.stringify({ ...current, header: { ...current.header, version: 1 } }))
    const parsed = parseCodeMap(v1)
    if (!parsed.ok) throw new Error(parsed.problems.join('\n'))
    const direct = v1 as CodeMap
    const diagram: UmlSpec = {
      kind: 'class',
      classes: [{ id: 'ProjectsController' }, { id: 'Project' }],
      relations: [{ from: 'ProjectsController', to: 'Project', kind: 'association' }],
    }
    expect(parsed.map.header.version).toBe(2)
    expect(detectEntryPoints(parsed.map).nodes).toEqual(detectEntryPoints(direct).nodes)
    expect(matchDiagram(diagram, parsed.map)).toEqual(matchDiagram(diagram, direct))
    expect(findUncoveredFlows(parsed.map, [])).toEqual(findUncoveredFlows(direct, []))
  })
})

describe('the readers of a map', () => {
  const plain = fixtureMap('adonis')
  const enriched = withFrameworkFacts(plain)
  /** A slice shows `assertOwner` as what it now is, a guard; nothing else changes. */
  function guarded<T extends { nodes: { key: string; kind: string }[] }>(
    slice: T | null,
  ): T | null {
    if (!slice) return slice
    return {
      ...slice,
      nodes: slice.nodes.map((node) =>
        node.key === `${OWNER}#assertOwner` ? { ...node, kind: 'guard' } : node,
      ),
    }
  }

  it('ignore the kinds of version 2 they do not know', () => {
    // The same summary, but for the count of edges, which counts every edge.
    const summary = summarizeCodeMap(plain)
    expect(summarizeCodeMap(enriched)).toEqual({
      ...summary,
      counts: { ...summary.counts, edges: enriched.edges.length },
    })
    expect(outlineCodeMap(enriched)).toEqual(outlineCodeMap(plain))
    expect(outlineCodeMap(enriched, { query: 'projects' })).toEqual(
      outlineCodeMap(plain, { query: 'projects' }),
    )
    expect(findUncoveredFlows(enriched, [])).toEqual(findUncoveredFlows(plain, []))
    expect(processSlice(enriched, SHOW)).toEqual(guarded(processSlice(plain, SHOW)))
    expect(flowSlice(enriched, SHOW)).toEqual(guarded(flowSlice(plain, SHOW)))
    for (const kind of ['package', 'component', 'class'] as const) {
      expect(structureSlice(enriched, [`${APP}/`], kind)).toEqual(
        structureSlice(plain, [`${APP}/`], kind),
      )
    }
    const entries = (map: CodeMap) => map.nodes.filter((node) => node.entry).map((node) => node.key)
    expect(entries(detectEntryPoints(enriched))).toEqual(entries(detectEntryPoints(plain)))
  })

  it('match diagrams the same way', () => {
    const diagram: UmlSpec = {
      kind: 'class',
      classes: [{ id: 'ProjectsController' }, { id: 'Project' }],
      relations: [{ from: 'ProjectsController', to: 'Project', kind: 'association' }],
    }
    const plainMatch = matchDiagram(diagram, plain)
    expect(matchDiagram(diagram, enriched)).toEqual(plainMatch)
    expect(codeSlice(enriched, plainMatch)).toEqual(guarded(codeSlice(plain, plainMatch)))

    const packages: UmlSpec = {
      kind: 'package',
      elements: [
        { id: 'projects', kind: 'package', label: 'projects' },
        { id: 'architectures', kind: 'package', label: 'architectures' },
      ],
      relations: [{ from: 'architectures', to: 'projects' }],
    }
    const packageMatch = matchDiagram(packages, plain)
    expect(matchDiagram(packages, enriched)).toEqual(packageMatch)
    expect(codeSlice(enriched, packageMatch)).toEqual(guarded(codeSlice(plain, packageMatch)))
  })

  it('leave the code graph and the conformance findings as they are without reads and writes', () => {
    // `buildArchitectureGraph` does not read `reads` / `writes` yet (a process touching a table
    // is a follow-up): the same map with and without them gives the same graph, byte for byte.
    const edges = enriched.edges.filter((edge) => edge.kind !== 'reads' && edge.kind !== 'writes')
    expect(edges.length).toBe(enriched.edges.length - 3)
    const without: CodeMap = {
      ...enriched,
      header: { ...enriched.header, edgeCount: edges.length },
      edges,
    }
    expect(JSON.stringify(buildArchitectureGraph(enriched))).toBe(
      JSON.stringify(buildArchitectureGraph(without)),
    )
    for (const diagram of [
      {
        kind: 'class',
        classes: [{ id: 'ProjectsController' }, { id: 'Project' }],
        relations: [{ from: 'ProjectsController', to: 'Project', kind: 'association' }],
      },
      {
        kind: 'package',
        elements: [
          { id: 'projects', kind: 'package', label: 'projects' },
          { id: 'architectures', kind: 'package', label: 'architectures' },
        ],
        relations: [{ from: 'projects', to: 'architectures' }],
      },
    ] satisfies UmlSpec[]) {
      const names = diagramElementNames(diagram)
      const sentences = (map: CodeMap) =>
        matchDiagram(diagram, map).findings.map((finding) => [
          MATCH_FINDING_LEVELS[finding.kind],
          describeMatchFinding(finding, (id) => names.get(id) ?? id),
        ])
      expect(sentences(enriched)).toEqual(sentences(without))
    }
    expect(findUncoveredFlows(enriched, [])).toEqual(findUncoveredFlows(without, []))
  })
})
