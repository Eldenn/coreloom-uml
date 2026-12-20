// Framing the requirement shown on the code graph: its levels read, then opened and the graph
// drawn again so that CodeGraph fits them in view (or, when they are all in view already, only
// selected), and the focus put back where the keyboard can go on from, never taken from where the
// owner moved it meanwhile.
import * as React from 'react'

import { SELECTED_HEADING_ID, type SpecGraph } from '@/code-graph/use-spec-graph'
import type { RequirementFocus } from '@/lib/spec-layer'

/** Where a choice of a requirement came from, read at the click. */
interface ChoiceOrigin {
  /** The element that had the focus when the requirement was chosen. */
  trigger: Element | null
  /**
   * The node panel the trigger was in: Radix keeps the focus in it while it closes (on its own
   * content once the trigger is gone), which counts as the focus still being on the trigger.
   */
  panel: Element | null
  /** The focus was in the graph or in a node's panel: it goes to the requirement's first node. */
  toNode: boolean
}

/** A choice of a requirement: its number among the choices, and the requirement chosen. */
interface FrameRequest {
  n: number
  id: number | null
}

/** CodeGraph's canvas, whose box a node must be inside to count as in view. */
const CANVAS = '[role="group"][aria-describedby]'

const nodeSelector = (key: string) => `[data-code-graph-node="${CSS.escape(key)}"]`

/** Whether the focus is in the graph or in a node's side panel. */
function inGraphOrPanel(element: Element | null, graph: HTMLElement | null): boolean {
  if (!element) return false
  return graph?.contains(element) === true || element.closest('[data-code-node-panel]') !== null
}

/** Every node of `focus` drawn, inside the canvas's box, with nothing left to read or to open. */
function allInView(
  focus: RequirementFocus | null,
  expanded: readonly string[],
  graph: HTMLElement | null,
): boolean {
  if (!focus || !graph || focus.targets.length === 0) return false
  // A module it sits on through a file stays one to open: it must be open already, like a holder.
  if (![...focus.holders, ...focus.toOpen].every((key) => expanded.includes(key))) return false
  const canvas = graph.querySelector(CANVAS)?.getBoundingClientRect()
  if (!canvas) return false
  return focus.targets.every((key) => {
    const box = graph.querySelector(nodeSelector(key))?.getBoundingClientRect()
    return (
      box !== undefined &&
      box.left >= canvas.left &&
      box.top >= canvas.top &&
      box.right <= canvas.right &&
      box.bottom <= canvas.bottom
    )
  })
}

/**
 * The requirement shown, framed at each choice (the one already shown included): the key that
 * remounts CodeGraph, and `show`, which changes the requirement in the address and asks a frame.
 * A choice whose nodes are all drawn and in view already is only selected: no remount.
 */
export function useFramedRequirement({
  spec,
  requirementId,
  reading,
  expanded,
  read,
  expand,
  onFramed,
  graphBox,
  listView,
  onSpecChange,
}: {
  spec: SpecGraph
  requirementId: number | null
  reading: boolean
  expanded: readonly string[]
  /** Starts reading the levels of these groups (drawn closed until `expand`). */
  read: (keys: readonly string[]) => void
  /** Opens these groups, with the remount: only the new mount lays them out. */
  expand: (keys: readonly string[]) => void
  onFramed: (key: string | null) => void
  graphBox: React.RefObject<HTMLDivElement | null>
  listView: boolean
  /** Writes the requirement shown to the address (none: `{}`). */
  onSpecChange: (state: { requirement?: number }) => void
}) {
  const [request, setRequest] = React.useState<FrameRequest>({ n: 0, id: null })
  const [inPlace, setInPlace] = React.useState(0)
  const originRef = React.useRef<ChoiceOrigin | null>(null)
  const { frame, tick, target } = useRequirementFrame({
    spec,
    requirementId,
    request,
    inPlace,
    reading,
    read,
    expand,
    onFramed,
  })
  useFrameFocus({ tick, target, graphBox, listView, originRef })
  const show = (requirement: number | null) => {
    if (requirement !== null) {
      const active = document.activeElement
      originRef.current = {
        trigger: active,
        panel: active?.closest('[data-code-node-panel]') ?? null,
        toNode: inGraphOrPanel(active, graphBox.current),
      }
      const next = request.n + 1
      setRequest({ n: next, id: requirement })
      if (allInView(spec.focusOf(requirement), expanded, graphBox.current)) setInPlace(next)
    }
    onSpecChange(requirement === null ? {} : { requirement })
  }
  return { frame, show }
}

/**
 * A requirement newly shown (a click, or the address), once its links are read: the levels of
 * the groups around its nodes start being read at once (`read`); once none is still being read,
 * the groups are opened (`expand`) and the graph drawn again from scratch (the key returned), so
 * that only the new mount lays them out and CodeGraph fits them in view, and its first node is
 * selected (`onFramed`). A choice made in place (`inPlace`: every node already in view) is only
 * selected. CodeGraph takes no set of nodes to frame or to highlight: this is the closest it
 * allows. State is adjusted while rendering, as React documents for state that follows a prop,
 * never in an effect. `tick` counts every frame, in place or not, for the focus.
 */
function useRequirementFrame({
  spec,
  requirementId,
  request,
  inPlace,
  reading,
  read,
  expand,
  onFramed,
}: {
  spec: SpecGraph
  requirementId: number | null
  /**
   * The last choice of a requirement: a new one frames it again, even the one shown. It waits for
   * the address to name its requirement (the router writes it a render later), so that it never
   * frames the one shown before.
   */
  request: FrameRequest
  /** The choice, among those counted, to select without a remount (0: none). */
  inPlace: number
  reading: boolean
  read: (keys: readonly string[]) => void
  expand: (keys: readonly string[]) => void
  onFramed: (key: string | null) => void
}): { frame: number; tick: number; target: string | null } {
  const [applied, setApplied] = React.useState({ key: null as string | null, n: 0 })
  const [pending, setPending] = React.useState<readonly string[] | null>(null)
  const [framed, setFramed] = React.useState({ frame: 0, tick: 0, target: null as string | null })
  const asked = `${String(requirementId)}:${String(request.n)}`
  const waiting = request.n > applied.n && request.id !== requirementId
  if (spec.ready && !waiting && asked !== applied.key) {
    setApplied({ key: asked, n: request.n })
    const focus = spec.focus
    const target = focus?.targets[0] ?? null
    if (request.n !== 0 && request.n === inPlace) {
      setPending(null)
      setFramed((prev) => ({ ...prev, tick: prev.tick + 1, target }))
      onFramed(target)
    } else if (focus && target !== null) {
      const keys = [...focus.holders, ...focus.toOpen]
      read(keys)
      setPending(keys)
    }
  }
  if (pending && !reading) {
    const target = spec.focus?.targets[0] ?? null
    expand(pending)
    setPending(null)
    setFramed((prev) => ({ frame: prev.frame + 1, tick: prev.tick + 1, target }))
    onFramed(target)
  }
  return framed
}

/** How long a framed node may take to be drawn before the focus goes to the heading instead. */
const FRAME_FOCUS_WAIT_MS = 3000

/**
 * After each frame, the focus goes to the requirement's first node once it is drawn when the
 * choice was made from the graph or a node's panel, else to the heading of the requirement shown.
 * It is moved only when it was lost (the page's body, or an element the remount took) or is still
 * on the element the choice was made from: focus the owner moved elsewhere while levels were read
 * is left where it is. A requirement shown by the address (no choice) moves the focus only when it
 * was in the graph before the remount. A node not drawn once the graph is laid out (the list
 * view, or out of a large graph's view) sends it to the heading.
 */
function useFrameFocus({
  tick,
  target,
  graphBox,
  listView,
  originRef,
}: {
  tick: number
  target: string | null
  graphBox: React.RefObject<HTMLDivElement | null>
  listView: boolean
  originRef: React.RefObject<ChoiceOrigin | null>
}) {
  // Whether the last element to take the focus was in the graph: a node the remount takes away
  // fires no focus event, so this still says where the focus was before it.
  const wasInGraph = React.useRef(false)
  React.useEffect(() => {
    const track = (event: FocusEvent) => {
      wasInGraph.current =
        event.target instanceof Element && graphBox.current?.contains(event.target) === true
    }
    document.addEventListener('focusin', track)
    return () => {
      document.removeEventListener('focusin', track)
    }
  }, [graphBox])

  // Read when a frame happens, never a reason to move the focus by itself.
  const place = React.useEffectEvent((): (() => void) | undefined => {
    const choice = originRef.current
    originRef.current = null
    // A requirement shown by the address leaves the focus alone unless the graph had it.
    if (!choice && !wasInGraph.current) return undefined
    const free = () => {
      const active = document.activeElement
      return (
        active === null ||
        active === document.body ||
        !active.isConnected ||
        (choice !== null && active === choice.trigger) ||
        choice?.panel?.contains(active) === true
      )
    }
    if (!free()) return undefined
    const heading = () => document.getElementById(SELECTED_HEADING_ID)?.focus()
    const toNode = choice ? choice.toNode : true
    if (!toNode || target === null || listView) {
      heading()
      return undefined
    }
    const key = target
    const until = performance.now() + FRAME_FOCUS_WAIT_MS
    let handle = 0
    const look = () => {
      // The owner may move the focus while the graph is laid out: then it stays where they put it.
      if (!free()) return
      // A node's panel still closing keeps the focus trapped in it: wait until it is gone.
      if (document.querySelector('[data-code-node-panel]')) {
        handle = requestAnimationFrame(look)
        return
      }
      const box = graphBox.current
      const node = box?.querySelector<HTMLElement>(nodeSelector(key))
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
    if (tick === 0) return
    return place()
  }, [tick])
}
