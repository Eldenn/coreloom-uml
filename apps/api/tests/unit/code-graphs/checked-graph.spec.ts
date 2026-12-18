import {
  type ArchitectureGraph,
  buildArchitectureGraph,
  CODE_MAP_LIMITS,
  type CodeMap,
} from '@coreloom-uml/codemap'
import { test } from '@japa/runner'
import { CodeGraphFailure } from '#app/code-graphs/constants/code-graph'
import { checkedGraphJson } from '#app/code-graphs/services/code-graph'

function smallGraph(): ArchitectureGraph {
  const path = 'src/orders/a.ts'
  const map: CodeMap = {
    header: { version: 2, extractor: { name: 'x', version: '1' }, nodeCount: 1, edgeCount: 0 },
    nodes: [{ key: path, name: 'a.ts', kind: 'file', path }],
    edges: [],
  }
  return buildArchitectureGraph(map)
}

test.group('checkedGraphJson', () => {
  test('answers the JSON of a graph its schema reads, within the size', ({ assert }) => {
    const graph = smallGraph()
    assert.deepEqual(checkedGraphJson(graph), { json: JSON.stringify(graph) })
  })

  test('refuses a graph its own schema refuses: nothing would read it back', ({ assert }) => {
    const graph = smallGraph()
    const [first, ...rest] = graph.nodes
    const broken = {
      ...graph,
      nodes: [{ ...first, name: 'x'.repeat(CODE_MAP_LIMITS.name + 1) }, ...rest],
    } as ArchitectureGraph
    assert.deepEqual(checkedGraphJson(broken), { failure: CodeGraphFailure.Invalid })
  })

  test('refuses a graph past the size it may be read back at', ({ assert }) => {
    const graph = smallGraph()
    const size = Buffer.byteLength(JSON.stringify(graph))
    assert.deepEqual(checkedGraphJson(graph, size - 1), { failure: CodeGraphFailure.TooLarge })
    assert.property(checkedGraphJson(graph, size), 'json')
  })
})
