// A time budget for the specification layer's aggregation on a large input: 5,000 drawn nodes and
// 500 requirements of 20 confirmed links each, half on drawn nodes and half on files placed through
// their folder. Measured at 7.5 to 8.7 ms for the aggregation and 0.6 ms for a focus on a developer
// machine (the median of the runs below); the budgets leave seven and twenty times that room for a
// slow CI runner.
import { describe, expect, it } from 'vitest'

import { type LayerNode, type LayerRequirement, requirementFocus, specLayer } from './spec-layer'

const APPS = 10
const MODULES = 490
const LEAVES = 5000 - APPS - MODULES
const REQUIREMENTS = 500
const LINKS = 20
const STATES = ['met', 'partial', 'not_met', 'undecidable', 'stale', 'unjudged'] as const

/** Budget for one aggregation (ms): the median of the runs must stay under it. */
const LAYER_BUDGET_MS = 60
/** Budget for one requirement's focus (ms). */
const FOCUS_BUDGET_MS = 15
const RUNS = 9

const appFolder = (a: number) => `apps/app-${String(a)}/`
const moduleFolder = (m: number) => `${appFolder(m % APPS)}app/module-${String(m)}/`

function largeGraph(): LayerNode[] {
  const nodes: LayerNode[] = []
  for (let a = 0; a < APPS; a++) nodes.push({ key: `app:${appFolder(a)}`, folder: appFolder(a) })
  for (let m = 0; m < MODULES; m++)
    nodes.push({
      key: `domain:${moduleFolder(m)}`,
      parent: `app:${appFolder(m % APPS)}`,
      folder: moduleFolder(m),
    })
  for (let l = 0; l < LEAVES; l++)
    nodes.push({ key: `route:leaf-${String(l)}`, parent: `domain:${moduleFolder(l % MODULES)}` })
  return nodes
}

function largeRequirements(): LayerRequirement[] {
  return Array.from({ length: REQUIREMENTS }, (_, r) => ({
    id: r + 1,
    coverage: STATES[r % STATES.length] ?? 'met',
    links: Array.from({ length: LINKS }, (_, i) => {
      const n = (r * 37 + i * 101) % LEAVES
      const onFile = i % 2 === 1
      const path = `${moduleFolder(n % MODULES)}services/file-${String(i)}.ts`
      return {
        requirementId: r + 1,
        codeKey: onFile ? `${path}#fn${String(i)}` : `route:leaf-${String(n)}`,
        state: 'confirmed' as const,
        orphaned: false,
        node: { path },
      }
    }),
  }))
}

function median(times: number[]): number {
  const sorted = [...times].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

describe('spec layer performance', () => {
  const nodes = largeGraph()
  const requirements = largeRequirements()

  it(`aggregates 5,000 nodes and 500 × 20 links within ${String(LAYER_BUDGET_MS)} ms`, () => {
    // Warm the JIT once, then time.
    const layer = specLayer(nodes, requirements)
    expect(layer.nodes.size).toBe(5000)
    expect(layer.placed.get(1)?.length).toBeGreaterThan(0)
    const times: number[] = []
    for (let run = 0; run < RUNS; run++) {
      const start = performance.now()
      specLayer(nodes, requirements)
      times.push(performance.now() - start)
    }
    console.info(`specLayer median ${median(times).toFixed(2)} ms over ${String(RUNS)} runs`)
    expect(median(times)).toBeLessThan(LAYER_BUDGET_MS)
  })

  it(`focuses one requirement within ${String(FOCUS_BUDGET_MS)} ms`, () => {
    const layer = specLayer(nodes, requirements)
    requirementFocus(nodes, layer, 1)
    const times: number[] = []
    for (let run = 0; run < RUNS; run++) {
      const start = performance.now()
      requirementFocus(nodes, layer, (run % REQUIREMENTS) + 1)
      times.push(performance.now() - start)
    }
    console.info(`requirementFocus median ${median(times).toFixed(2)} ms over ${String(RUNS)} runs`)
    expect(median(times)).toBeLessThan(FOCUS_BUDGET_MS)
  })
})
