import type { UmlSpec } from '@coreloom-uml/uml'
import { describe, expect, it } from 'vitest'

import {
  type CodeEdge,
  type CodeMap,
  type CodeNode,
  columnKey,
  domainKey,
  parseCodeMap,
  routeKey,
  tableKey,
} from './code-map.ts'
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
  ]
  const edges: CodeEdge[] = [
    { from: SHOW, to: route, kind: 'serves', confidence: 'extracted' },
    { from: SHOW, to: table, kind: 'reads', confidence: 'inferred' },
    { from: table, to: column, kind: 'contains', confidence: 'extracted' },
    { from: domainKey(PROJECTS), to: CONTROLLER, kind: 'contains', confidence: 'extracted' },
  ]
  const result = parseCodeMap({
    header: {
      ...map.header,
      nodeCount: map.nodes.length + nodes.length,
      edgeCount: map.edges.length + edges.length,
    },
    nodes: [...map.nodes, ...nodes],
    edges: [...map.edges, ...edges],
  })
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return result.map
}

describe('the readers of a map', () => {
  const plain = fixtureMap('adonis')
  const enriched = withFrameworkFacts(plain)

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
    expect(processSlice(enriched, SHOW)).toEqual(processSlice(plain, SHOW))
    expect(flowSlice(enriched, SHOW)).toEqual(flowSlice(plain, SHOW))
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
    expect(codeSlice(enriched, plainMatch)).toEqual(codeSlice(plain, plainMatch))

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
    expect(codeSlice(enriched, packageMatch)).toEqual(codeSlice(plain, packageMatch))
  })
})
