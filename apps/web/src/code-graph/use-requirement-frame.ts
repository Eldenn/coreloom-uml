// Framing the requirement shown on the code graph: its levels opened, the graph drawn again so
// that CodeGraph fits them in view, and the focus put back where the keyboard can go on from.
import * as React from 'react'

import { SELECTED_HEADING_ID, type SpecGraph } from '@/code-graph/use-spec-graph'

/**
 * The requirement shown, framed at each choice (the one already shown included): the key that
 * remounts CodeGraph, and `show`, which changes the requirement in the address and asks a frame.
 */
export function useFramedRequirement({
  spec,
  requirementId,
  reading,
  reveal,
  onFramed,
  graphBox,
  listView,
  onSpecChange,
}: {
  spec: SpecGraph
  requirementId: number | null
  reading: boolean
  reveal: (keys: readonly string[]) => void
  onFramed: (key: string | null) => void
  graphBox: React.RefObject<HTMLDivElement | null>
  listView: boolean
  /** Writes the requirement shown to the address (none: `{}`). */
  onSpecChange: (state: { requirement?: number }) => void
}) {
  const [request, setRequest] = React.useState(0)
  const { frame, target } = useRequirementFrame({
    spec,
    requirementId,
    request,
    reading,
    reveal,
    onFramed,
  })
  useFrameFocus(frame, target, graphBox, listView)
  const show = (requirement: number | null) => {
    if (requirement !== null) setRequest((count) => count + 1)
    onSpecChange(requirement === null ? {} : { requirement })
  }
  return { frame, show }
}

/**
 * A requirement newly shown (a click, or the address), once its links are read: the groups around
 * its nodes are drawn open (`reveal`) and the modules it sits on through a file are read; then, once
 * no level is still being read, the graph is drawn again from scratch (the key returned) so that
 * CodeGraph fits the opened level in view, and its first node is selected (`onFramed`). CodeGraph
 * takes no set of nodes to frame or to highlight: this is the closest it allows (see the report of
 * the specification layer). State is adjusted while rendering, as React documents for state that
 * follows a prop, never in an effect.
 */
export function useRequirementFrame({
  spec,
  requirementId,
  request,
  reading,
  reveal,
  onFramed,
}: {
  spec: SpecGraph
  requirementId: number | null
  /** Counts the choices of a requirement: a new one frames it again, even the one shown. */
  request: number
  reading: boolean
  reveal: (keys: readonly string[]) => void
  onFramed: (key: string | null) => void
}): { frame: number; target: string | null } {
  const [applied, setApplied] = React.useState<string | null>(null)
  const [framing, setFraming] = React.useState(false)
  const [framed, setFramed] = React.useState({ frame: 0, target: null as string | null })
  const asked = `${String(requirementId)}:${String(request)}`
  if (spec.ready && asked !== applied) {
    setApplied(asked)
    const focus = spec.focus
    if (focus && focus.targets.length > 0) {
      reveal([...focus.holders, ...focus.toOpen])
      setFraming(true)
    }
  }
  if (framing && !reading) {
    const target = spec.focus?.targets[0] ?? null
    setFraming(false)
    setFramed((prev) => ({ frame: prev.frame + 1, target }))
    onFramed(target)
  }
  return framed
}

/** How long a framed node may take to be drawn before the focus goes to the heading instead. */
const FRAME_FOCUS_WAIT_MS = 3000

/**
 * The remount that frames a requirement takes the graph's DOM, and the focus with it when it was
 * there: after each frame, the focus goes to the first node of the requirement once it is drawn
 * when it was in the graph (or nowhere, on the page's body), else to the heading of the
 * requirement shown, so that the keyboard never lands back at the top of the page. A node not
 * drawn once the graph is laid out (the list view, or out of a large graph's view) sends it to the
 * heading too.
 */
export function useFrameFocus(
  frame: number,
  target: string | null,
  graphBox: React.RefObject<HTMLDivElement | null>,
  listView: boolean,
) {
  // Read when a frame happens, never a reason to move the focus by itself.
  const place = React.useEffectEvent((): (() => void) | undefined => {
    const heading = () => document.getElementById(SELECTED_HEADING_ID)?.focus()
    const active = document.activeElement
    const inGraph =
      active === null || active === document.body || graphBox.current?.contains(active) === true
    if (!inGraph || target === null || listView) {
      heading()
      return undefined
    }
    const key = target
    const until = performance.now() + FRAME_FOCUS_WAIT_MS
    let handle = 0
    const look = () => {
      const box = graphBox.current
      const node = box?.querySelector<HTMLElement>(`[data-code-graph-node="${CSS.escape(key)}"]`)
      if (node) {
        node.focus()
        return
      }
      const busy = box?.querySelector('[aria-busy="true"]') != null
      if ((!busy && box?.querySelector('[data-code-graph-node]')) || performance.now() > until) {
        heading()
        return
      }
      handle = requestAnimationFrame(look)
    }
    handle = requestAnimationFrame(look)
    return () => {
      cancelAnimationFrame(handle)
    }
  })
  React.useEffect(() => {
    if (frame === 0) return
    return place()
  }, [frame])
}
