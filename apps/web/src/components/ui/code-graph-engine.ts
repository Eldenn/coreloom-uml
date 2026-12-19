'use client'

// Coreloom UI — CodeGraph layout engine. Starts the layout worker when a graph mounts (its chunk,
// with ELK, loads only then), sends it the drawn graph and answers the boxes. Where no worker can
// start (tests, a server render, a bundle without worker support) or the worker fails, the plain
// layered layout of code-graph-layout.ts stands in, so the graph still draws.
import * as React from 'react'

import {
  type Box,
  type CodeGraphLayoutRequest,
  type CodeGraphLayoutResponse,
  type CodeGraphPositions,
  fallbackLayout,
  type LayoutGraph,
  positionsOf,
  stabiliseLayout,
} from '@/components/ui/code-graph-layout'

interface LayoutEngine {
  layout: (
    graph: LayoutGraph,
    previous: CodeGraphPositions | undefined,
  ) => Promise<Map<string, Box>>
  dispose: () => void
}

function startWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null
  try {
    return new Worker(new URL('./code-graph-layout.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return null
  }
}

function withoutWorker(graph: LayoutGraph, previous: CodeGraphPositions | undefined) {
  return stabiliseLayout(graph, fallbackLayout(graph), previous)
}

function createLayoutEngine(): LayoutEngine {
  let worker = startWorker()
  let next = 0
  const pending = new Map<
    number,
    { resolve: (boxes: Map<string, Box>) => void; fallback: () => void }
  >()
  const fail = () => {
    worker?.terminate()
    worker = null
    for (const job of pending.values()) job.fallback()
    pending.clear()
  }
  if (worker) {
    worker.onmessage = (event: MessageEvent<CodeGraphLayoutResponse>) => {
      const job = pending.get(event.data.id)
      if (!job) return
      pending.delete(event.data.id)
      if (event.data.boxes) job.resolve(new Map(Object.entries(event.data.boxes)))
      else job.fallback()
    }
    // A worker that can't load (a blocked chunk, a CSP) falls back for good.
    worker.onerror = fail
  }
  return {
    layout(graph, previous) {
      if (!worker) return Promise.resolve(withoutWorker(graph, previous))
      const id = ++next
      const request: CodeGraphLayoutRequest = {
        id,
        graph: { nodes: graph.nodes, edges: graph.edges },
        previous,
      }
      return new Promise((resolve) => {
        pending.set(id, {
          resolve,
          fallback: () => {
            resolve(withoutWorker(graph, previous))
          },
        })
        worker?.postMessage(request)
      })
    },
    dispose() {
      worker?.terminate()
      worker = null
      pending.clear()
    },
  }
}

type LayoutState<G extends LayoutGraph> =
  { status: 'idle' } | { status: 'ready'; graph: G; boxes: ReadonlyMap<string, Box> }

/**
 * The boxes of `graph`, laid out off the main thread. While a new layout runs, the last one stays
 * (`busy` is true); `previous` seeds the first layout, then each layout seeds the next.
 */
function useCodeGraphLayout<G extends LayoutGraph>(
  graph: G,
  previous: CodeGraphPositions | undefined,
  onLayout: ((positions: CodeGraphPositions) => void) | undefined,
) {
  const [state, setState] = React.useState<LayoutState<G>>({ status: 'idle' })
  const engine = React.useRef<LayoutEngine | null>(null)
  const last = React.useRef<CodeGraphPositions | undefined>(previous)
  const report = React.useRef(onLayout)
  React.useEffect(() => {
    report.current = onLayout
  }, [onLayout])

  React.useEffect(() => {
    const own = createLayoutEngine()
    engine.current = own
    return () => {
      own.dispose()
      engine.current = null
    }
  }, [])

  React.useEffect(() => {
    const own = engine.current
    if (!own) return
    let live = true
    own.layout(graph, last.current).then(
      (boxes) => {
        if (!live) return
        const positions = positionsOf(boxes)
        last.current = { ...last.current, ...positions }
        // A transition: React renders the laid-out graph in slices, between which the page still
        // answers clicks and keys (a large graph's render would otherwise be one long task).
        React.startTransition(() => {
          setState({ status: 'ready', graph, boxes })
        })
        report.current?.(positions)
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [graph])

  const ready = state.status === 'ready'
  return {
    layout: ready ? state : null,
    busy: !ready || state.graph !== graph,
  }
}

export { createLayoutEngine, type LayoutEngine, useCodeGraphLayout }
