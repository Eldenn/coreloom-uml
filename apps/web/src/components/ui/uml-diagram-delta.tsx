'use client'

// Coreloom UI — UmlDiagram delta. What changed between two versions of a diagram, laid over one of
// them (before and after a milestone, or a proposed change): a ring in the change's colour around
// an element and a badge on its corner with an icon that says the change without colour, and a
// line drawn in that colour with the same badge. The words go into each part's accessible name.
// UmlDiagram and SequenceDiagramView draw them; the app only passes the list.
import { DiffIcon, type LucideIcon, MinusIcon, MoveIcon, PlusIcon, RouteIcon } from 'lucide-react'
import * as React from 'react'

import { Badge } from '@/components/ui/badge'
import {
  BADGE_LOOK,
  BADGE_SPOT,
  sequenceSpots,
  useBadgeScale,
} from '@/components/ui/uml-diagram-annotations'
import { type Messages, useCoreloomI18n } from '@/lib/i18n'
import type { SequenceLayout } from '@/lib/uml-sequence'
import { cn } from '@/lib/utils'

/** What happened to a part between two versions of a diagram. */
type UmlDeltaChange = 'added' | 'removed' | 'changed' | 'moved' | 'rewired'

/**
 * One part marked: an element by id (a sequence step as `step:<path>`, as annotations name them),
 * or a relation by its index in the diagram's relation list (transitions for a state diagram), the
 * same indexes `selection` uses.
 */
type UmlDeltaMark =
  { element: string; change: UmlDeltaChange } | { relation: number; change: UmlDeltaChange }

type DeltaText = Messages['diagramDelta']
type BlockNames = Messages['diagram']['sequence']['blocks']

/** The marks by element id and by relation index; the last one wins when a part comes twice. */
interface DeltaMarks {
  elements: ReadonlyMap<string, UmlDeltaChange>
  relations: ReadonlyMap<number, UmlDeltaChange>
}

const ICON: Record<UmlDeltaChange, LucideIcon> = {
  added: PlusIcon,
  removed: MinusIcon,
  changed: DiffIcon,
  moved: MoveIcon,
  rewired: RouteIcon,
}

/**
 * The badge's colours. Moved and rewired use `info`, not `primary`: primary is the selection's
 * colour, and a moved element must not read as a selected one. The icon tells the two apart.
 */
const TONE: Record<UmlDeltaChange, string> = {
  added: 'bg-success-subtle text-success',
  removed: 'bg-destructive-subtle text-destructive',
  changed: 'bg-warning-subtle text-warning',
  moved: 'bg-info-subtle text-info',
  rewired: 'bg-info-subtle text-info',
}

/** The ring around a marked box; a removed one is dashed, so it isn't told by colour alone. */
const RING: Record<UmlDeltaChange, string> = {
  added: 'border-success',
  removed: 'border-dashed border-destructive',
  changed: 'border-warning',
  moved: 'border-info',
  rewired: 'border-info',
}

/** The stroke of a marked line, participant or message. */
const STROKE: Record<UmlDeltaChange, string> = {
  added: 'var(--color-success)',
  removed: 'var(--color-destructive)',
  changed: 'var(--color-warning)',
  moved: 'var(--color-info)',
  rewired: 'var(--color-info)',
}

/** A removed line is dotted: shorter dashes than a dependency's, so the two stay apart. */
const REMOVED_DASH = '2 4'

function deltaMarks(delta: readonly UmlDeltaMark[] | undefined): DeltaMarks {
  const elements = new Map<string, UmlDeltaChange>()
  const relations = new Map<number, UmlDeltaChange>()
  for (const mark of delta ?? []) {
    if ('element' in mark) elements.set(mark.element, mark.change)
    else relations.set(mark.relation, mark.change)
  }
  return { elements, relations }
}

/** What a drawing needs to lay the marks over its parts. */
interface DeltaLayer extends DeltaMarks {
  t: DeltaText
}

/** The marks to draw: none while an image is made (the image shows the diagram itself). */
function useDeltaLayer(delta: readonly UmlDeltaMark[] | undefined, exporting: boolean): DeltaLayer {
  const t = useCoreloomI18n().messages.diagramDelta
  return { ...deltaMarks(exporting ? undefined : delta), t }
}

/** The stroke of a marked line or sequence part, over its own (a selection's still wins). */
function deltaStroke(change: UmlDeltaChange | undefined): React.CSSProperties | undefined {
  if (!change) return undefined
  return {
    stroke: STROKE[change],
    strokeWidth: 2,
    ...(change === 'removed' ? { strokeDasharray: REMOVED_DASH } : {}),
  }
}

/** The badge: an icon that says the change. Its words are in the part's own name. */
function DeltaBadge({
  change,
  className,
  style,
}: {
  change: UmlDeltaChange
  className?: string
  style?: React.CSSProperties | undefined
}) {
  const Icon = ICON[change]
  return (
    <span
      data-slot="uml-delta"
      data-change={change}
      aria-hidden
      className={cn(BADGE_SPOT, 'pointer-events-none', className)}
      style={style}
    >
      <Badge variant="outline" className={cn(BADGE_LOOK, 'border-transparent', TONE[change])}>
        <Icon />
      </Badge>
    </span>
  )
}

/** What every canvas node receives: the change the canvas found for it. */
interface ChangedProps {
  data: { delta?: UmlDeltaChange | undefined }
}

/**
 * A node shape with its change: a ring just outside the box (outside an annotation's or the
 * selection's ring, so both show) and a badge just outside the top left corner (an annotation's
 * is on the top right).
 */
function withDelta<P extends ChangedProps>(Shape: React.ComponentType<P>) {
  function Changed(props: P) {
    const change = props.data.delta
    // Outside the top left corner, growing away from the box as the view zooms out: on a small
    // box (a state, a pseudo-state) it would cover the name.
    const scale = useBadgeScale('bottom right')
    return (
      <>
        <Shape {...props} />
        {change && (
          <>
            <span
              aria-hidden
              data-slot="uml-delta-ring"
              className={cn(
                'pointer-events-none absolute -inset-1 rounded-[10px] border-2',
                RING[change],
              )}
            />
            <DeltaBadge
              change={change}
              style={scale}
              className="right-[calc(100%-6px)] bottom-[calc(100%-6px)]"
            />
          </>
        )}
      </>
    )
  }
  return Changed
}

/**
 * The badge of a marked line, at its label point; beside the label when it has one, so neither
 * covers the other.
 */
function EdgeDeltaBadge({
  change,
  at,
  label,
}: {
  change: UmlDeltaChange
  at: { x: number; y: number }
  /** The label's width, when the line has one. */
  label: number | null
}) {
  const x = label === null ? at.x : at.x - label / 2 - 16
  return (
    <DeltaBadge
      change={change}
      className="nodrag nopan"
      style={{
        transform: `translate(-50%, -50%) translate(${String(x)}px, ${String(at.y)}px)`,
      }}
    />
  )
}

/**
 * Where a change's badge goes on a sequence diagram: left of an annotation's badge on a
 * participant, a note or a block, and just left of a message's left end, clear of its text and
 * its number (an annotation's sits at its right end).
 */
function deltaSpots(layout: SequenceLayout, top: number, blocks: BlockNames) {
  const spots = new Map(
    [...sequenceSpots(layout, top, blocks)].map(([id, spot]) => [
      id,
      { x: spot.x - 28, y: spot.y },
    ]),
  )
  for (const item of layout.items) {
    if (item.type === 'message')
      spots.set(item.id, { x: Math.min(item.from, item.to) - 18, y: top + item.y - 14 })
  }
  return spots
}

/** The badges over a sequence diagram's SVG, on its participants and steps. */
function SequenceDelta({
  layout,
  marks,
  top = 0,
}: {
  layout: SequenceLayout
  marks: ReadonlyMap<string, UmlDeltaChange>
  /** How far below the box's top the drawing starts. */
  top?: number
}) {
  const blocks = useCoreloomI18n().messages.diagram.sequence.blocks
  if (!marks.size) return null
  const spots = deltaSpots(layout, top, blocks)
  return [...marks].map(([id, change]) => {
    const spot = spots.get(id)
    if (!spot) return null
    return (
      <DeltaBadge
        key={id}
        change={change}
        className="-translate-x-1/2 -translate-y-1/2"
        style={{ left: spot.x, top: spot.y }}
      />
    )
  })
}

/** The participants that changed, in words: the drawing is hidden from screen readers. */
function ParticipantChanges({
  names,
  marks,
  t,
}: {
  names: ReadonlyMap<string, string>
  marks: ReadonlyMap<string, UmlDeltaChange>
  t: DeltaText
}) {
  const changed = [...names].flatMap(([id, name]) => {
    const change = marks.get(id)
    return change ? [{ id, name, change }] : []
  })
  if (!changed.length) return null
  return (
    <>
      <p>{t.participants}</p>
      <ul>
        {changed.map(({ id, name, change }) => (
          <li key={id}>{t.participant(name, t.change[change])}</li>
        ))}
      </ul>
    </>
  )
}

export {
  DeltaBadge,
  type DeltaLayer,
  type DeltaMarks,
  deltaMarks,
  deltaStroke,
  EdgeDeltaBadge,
  ParticipantChanges,
  SequenceDelta,
  type UmlDeltaChange,
  type UmlDeltaMark,
  useDeltaLayer,
  withDelta,
}
