// Where the nodes of a project's code graph were laid out, kept in this browser (`localStorage`,
// one entry per project, by code key) and given back to CodeGraph as `previousPositions`, so the
// graph keeps its shape from one visit to the next and from one map to the next.
import * as React from 'react'

import type { CodeGraphPositions } from '@/components/ui/code-graph'
import { mergePositions, positionsStorageKey, readPositions } from '@/lib/code-graph-view'

function readEntry(projectId: number): string | null {
  try {
    return window.localStorage.getItem(positionsStorageKey(projectId))
  } catch {
    return null
  }
}

/**
 * The positions kept for the project when the graph mounts, and a function that keeps a new
 * layout's. CodeGraph reads `previousPositions` once, then seeds each layout with the one before,
 * so the entry is read once and only written afterwards.
 */
export function useKeptPositions(projectId: number) {
  const [initial] = React.useState(() => readPositions(readEntry(projectId)))
  const keep = React.useCallback(
    (positions: CodeGraphPositions) => {
      try {
        const merged = mergePositions(readPositions(readEntry(projectId)), positions)
        window.localStorage.setItem(positionsStorageKey(projectId), JSON.stringify(merged))
      } catch {
        // A full or blocked storage only costs the layout its memory.
      }
    },
    [projectId],
  )
  return { previousPositions: initial, keep }
}
