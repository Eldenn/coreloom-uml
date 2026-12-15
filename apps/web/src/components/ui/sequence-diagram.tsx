'use client'

// Coreloom UI — SequenceDiagramView. A sequence diagram as an SVG: participants and actors at the
// top and bottom, lifelines, messages with their arrows (and numbers with autonumber), activation
// bars, notes, and loop / alt / opt / par / critical / break frames. Screen readers get the same
// steps as an ordered list. With `onSelect`, a click picks a participant or a step (an editor
// gives keyboard users another way to them). With `fit`, a still picture scaled to its box (a
// thumbnail) with one accessible name. UmlDiagram uses it for `kind: 'sequence'`.
import * as React from 'react'

import {
  ANNOTATION_STROKE,
  AnnotationContext,
  annotationMap,
  SequenceAnnotations,
  type UmlAnnotation,
} from '@/components/ui/uml-diagram-annotations'
import {
  DiagramContextMenu,
  sequenceMenu,
  type UmlContextActions,
} from '@/components/ui/uml-diagram-context'
import {
  type DeltaLayer,
  deltaStroke,
  ParticipantChanges,
  SequenceDelta,
  type UmlDeltaMark,
  useDeltaLayer,
} from '@/components/ui/uml-diagram-delta'
import { SequenceMarkers } from '@/components/ui/uml-diagram-markers'
import { type Messages, useCoreloomI18n } from '@/lib/i18n'
import type { SequenceArrow, SequenceDiagram, SequenceStep } from '@/lib/uml'
import {
  layoutSequence,
  type SequenceColumn,
  type SequenceItem,
  type SequenceLayout,
} from '@/lib/uml-sequence'
import { cn } from '@/lib/utils'

interface SequenceDiagramViewProps {
  diagram: SequenceDiagram
  /** CSS max height; taller diagrams scroll. */
  maxHeight?: number | string
  /** The accessible name. Default: "Sequence diagram". */
  label?: string
  /** Participant ids and step ids (`step:2`, see uml-edit-sequence.ts) drawn as selected. */
  selected?: readonly string[]
  /** A click on a participant or a step (null: on nothing); `additive` with Ctrl, ⌘ or Shift. */
  onSelect?: (id: string | null, additive: boolean) => void
  /** A status on participants and messages: their outline in its colour, and a badge. */
  annotations?: readonly UmlAnnotation[] | undefined
  /** Makes each badge a button that hands its participant or step id back. */
  onAnnotationSelect?: ((element: string) => void) | undefined
  /**
   * What changed between two versions: participants and steps (`step:<path>`) by id, drawn in the
   * change's colour with a badge, and said in the steps list. Relation marks don't apply here.
   */
  delta?: readonly UmlDeltaMark[] | undefined
  /**
   * A still picture scaled into its box (`maxHeight` is then its height): not focusable, one
   * accessible name, no step list. Default: false.
   */
  fit?: boolean
  /**
   * The app's entries in the menu a right-click, a long press or the context-menu key opens on a
   * participant (`element`) or a step (on the focused drawing: the one selected). Without it, or
   * when it returns none, the browser's own menu stays.
   */
  contextActions?: UmlContextActions
  ref?: React.Ref<HTMLDivElement>
  className?: string
}

const PICKED = 'stroke-primary [stroke-width:2px]'

/** The sequence strings, and how a label follows a name ("Shopper to Web app, call: Pay"). */
type SequenceText = Messages['diagram']['sequence'] & { say: Messages['diagram']['labelled'] }

const DASHED: ReadonlySet<SequenceArrow> = new Set([
  'reply',
  'dottedLine',
  'dottedLost',
  'dottedAsync',
])
const HEAD: Record<SequenceArrow, 'filled' | 'open' | 'cross' | null> = {
  sync: 'filled',
  reply: 'filled',
  line: null,
  dottedLine: null,
  lost: 'cross',
  dottedLost: 'cross',
  async: 'open',
  dottedAsync: 'open',
}

function Lines({
  text,
  x,
  y,
  anchor = 'middle',
}: {
  text: string
  x: number
  y: number
  anchor?: 'middle' | 'start'
}) {
  const lines = text.split('\n')
  return (
    <text
      x={x}
      y={y - (lines.length - 1) * 16}
      textAnchor={anchor}
      className="fill-foreground text-[12.5px]"
    >
      {lines.map((line, i) => (
        // eslint-disable-next-line @eslint-react/no-array-index-key -- lines may repeat
        <tspan key={i} x={x} dy={i === 0 ? 0 : 16}>
          {line}
        </tspan>
      ))}
    </text>
  )
}

/**
 * The outline of a changed or annotated participant or step: the change's colour (and a removed
 * part's dashes), then the annotation's colour over it. A selection's outline wins.
 */
type Tones = ReadonlyMap<string, React.CSSProperties>
type Tone = React.CSSProperties | undefined

function toneStyle(tone: Tone, picked: boolean) {
  return picked ? undefined : tone
}

function sequenceTones(annotations: ReadonlyMap<string, UmlAnnotation>, delta: DeltaLayer): Tones {
  const ids = new Set([...annotations.keys(), ...delta.elements.keys()])
  return new Map(
    [...ids].map((id) => {
      const status = annotations.get(id)?.status
      return [
        id,
        {
          ...deltaStroke(delta.elements.get(id)),
          ...(status ? { stroke: ANNOTATION_STROKE[status], strokeWidth: 2 } : {}),
        },
      ]
    }),
  )
}

function Participant({
  col,
  y,
  actor,
  picked,
  tone,
}: {
  col: SequenceColumn
  y: number
  actor: boolean
  picked: boolean
  tone: Tone
}) {
  const toned = toneStyle(tone, picked)
  if (col.kind === 'actor') {
    const cx = col.x
    return (
      <g
        data-id={col.id}
        className={picked ? 'stroke-primary' : 'stroke-fg-secondary'}
        fill="none"
        strokeWidth={1.5}
        style={toned}
      >
        <rect x={cx - 30} y={y} width={60} height={60} className="fill-transparent stroke-none" />
        <circle cx={cx} cy={y + 9} r={6} />
        <path
          d={`M${String(cx)} ${String(y + 15)} V${String(y + 30)} M${String(cx - 9)} ${String(y + 20)} H${String(cx + 9)} M${String(cx)} ${String(y + 30)} L${String(cx - 8)} ${String(y + 40)} M${String(cx)} ${String(y + 30)} L${String(cx + 8)} ${String(y + 40)}`}
        />
        <text
          x={cx}
          y={y + 56}
          textAnchor="middle"
          stroke="none"
          className="fill-foreground text-[13px] font-semibold"
        >
          {col.label}
        </text>
      </g>
    )
  }
  const top = actor ? y + 10 : y
  return (
    <g data-id={col.id}>
      <rect
        x={col.x - col.width / 2}
        y={top}
        width={col.width}
        height={40}
        rx={6}
        className={cn('fill-card stroke-border-strong', picked && PICKED)}
        style={toned}
      />
      <text
        x={col.x}
        y={top + 25}
        textAnchor="middle"
        className="fill-foreground text-[13px] font-semibold"
      >
        {col.label}
      </text>
    </g>
  )
}

function Message({
  item,
  markers,
  picked,
  tone,
}: {
  item: Extract<SequenceItem, { type: 'message' }>
  markers: string
  picked: boolean
  tone: Tone
}) {
  const head = HEAD[item.arrow]
  const style = {
    stroke: picked ? 'var(--color-primary)' : 'var(--diagram-edge)',
    strokeWidth: picked ? 2 : 1.25,
    ...(DASHED.has(item.arrow) ? { strokeDasharray: '5 4' } : {}),
    ...toneStyle(tone, picked),
    fill: 'none',
  }
  const end = head ? `url(#${markers}-${head})` : undefined
  const left = Math.min(item.from, item.to)
  const mid = item.self ? item.from + 12 : left + Math.abs(item.to - item.from) / 2
  const right = Math.max(item.from, item.to)
  return (
    <g data-id={item.id}>
      {/* A band to click on, wider than the line. */}
      <rect
        x={left}
        y={item.y - 24}
        width={Math.max(right - left, item.self ? 48 : 0)}
        height={item.self ? 52 : 32}
        className="fill-transparent"
      />
      {item.self ? (
        <path
          d={`M${String(item.from)} ${String(item.y)} H${String(item.from + 40)} V${String(item.y + 22)} H${String(item.from + 2)}`}
          style={style}
          markerEnd={end}
        />
      ) : (
        <line x1={item.from} y1={item.y} x2={item.to} y2={item.y} style={style} markerEnd={end} />
      )}
      {item.number !== undefined && (
        <g>
          <circle cx={item.from} cy={item.y} r={9} className="fill-foreground" />
          <text
            x={item.from}
            y={item.y + 3.5}
            textAnchor="middle"
            className="fill-background text-[10px] font-semibold"
          >
            {item.number}
          </text>
        </g>
      )}
      {item.text && (
        <Lines
          text={item.text}
          x={item.self ? item.from + 48 : mid}
          y={item.y - 8}
          anchor={item.self ? 'start' : 'middle'}
        />
      )}
    </g>
  )
}

function Block({
  item,
  t,
  picked,
  tone,
}: {
  item: Extract<SequenceItem, { type: 'block' }>
  t: SequenceText
  picked: boolean
  tone: Tone
}) {
  const name = t.blocks[item.kind]
  const tab = name.length * 6.6 + 18
  return (
    <g data-id={item.id}>
      <rect
        x={item.x}
        y={item.y}
        width={item.width}
        height={item.height}
        rx={4}
        className={cn('fill-inset/40 stroke-border-strong', picked && PICKED)}
        style={toneStyle(tone, picked)}
      />
      <path
        d={`M${String(item.x)} ${String(item.y + 20)} H${String(item.x + tab)} L${String(item.x + tab + 8)} ${String(item.y + 12)} V${String(item.y)}`}
        className="fill-secondary stroke-border-strong"
      />
      <text x={item.x + 8} y={item.y + 14} className="fill-foreground text-[11px] font-semibold">
        {name}
      </text>
      {item.sections[0]?.label && (
        <text x={item.x + tab + 16} y={item.y + 14} className="fill-fg-secondary text-[12px]">
          [{item.sections[0].label}]
        </text>
      )}
      {item.sections.slice(1).map((s) => (
        <g key={s.y}>
          <line
            x1={item.x}
            x2={item.x + item.width}
            y1={s.y}
            y2={s.y}
            strokeDasharray="5 4"
            className="stroke-border-strong"
          />
          <text x={item.x + 8} y={s.y + 16} className="fill-fg-secondary text-[12px]">
            [{[t.sections[item.kind], s.label].filter(Boolean).join(' ')}]
          </text>
        </g>
      ))}
    </g>
  )
}

function Item({
  item,
  markers,
  t,
  selected,
  tones,
}: {
  item: SequenceItem
  markers: string
  t: SequenceText
  selected: ReadonlySet<string>
  tones: Tones
}) {
  const picked = 'id' in item && selected.has(item.id)
  const tone = 'id' in item ? tones.get(item.id) : undefined
  switch (item.type) {
    case 'message':
      return <Message item={item} markers={markers} picked={picked} tone={tone} />
    case 'note':
      return (
        <g data-id={item.id}>
          <rect
            x={item.x}
            y={item.y}
            width={item.width}
            height={item.height}
            rx={3}
            className={cn('fill-warning-subtle stroke-border-strong', picked && PICKED)}
            style={toneStyle(tone, picked)}
          />
          <Lines
            text={item.text}
            x={item.x + 10}
            y={item.y + 20 + (item.text.split('\n').length - 1) * 16}
            anchor="start"
          />
        </g>
      )
    case 'activation':
      return (
        <rect
          x={item.x - 5}
          y={item.y1}
          width={10}
          height={Math.max(8, item.y2 - item.y1)}
          className="fill-secondary stroke-border-strong"
        />
      )
    case 'block':
      return <Block item={item} t={t} picked={picked} tone={tone} />
  }
}

/** The steps in words, for screen readers; a changed step starts with its change. */
function StepList({
  steps,
  names,
  t,
  delta,
  path = 'step:',
}: {
  steps: readonly SequenceStep[]
  names: Map<string, string>
  t: SequenceText
  delta: DeltaLayer
  /** The id of this list's steps up to their index: `step:` at the top, `step:2.1.` in a block. */
  path?: string
}) {
  const name = (id: string) => names.get(id) ?? id
  return (
    <ol>
      {steps.map((step, i) => {
        const id = `${path}${String(i)}`
        const change = delta.elements.get(id)
        return (
          // eslint-disable-next-line @eslint-react/no-array-index-key -- steps have no ids; order is meaning
          <li key={i}>
            {change && delta.t.step(delta.t.change[change])}
            <StepText step={step} id={id} name={name} names={names} t={t} delta={delta} />
          </li>
        )
      })}
    </ol>
  )
}

function StepText({
  step,
  id,
  name,
  names,
  t,
  delta,
}: {
  step: SequenceStep
  id: string
  name: (id: string) => string
  names: Map<string, string>
  t: SequenceText
  delta: DeltaLayer
}) {
  switch (step.type) {
    case 'message': {
      const kind = t.arrows[step.arrow]
      const who =
        step.from === step.to
          ? t.self(name(step.from), kind)
          : t.message(name(step.from), name(step.to), kind)
      return step.text ? t.say(who, step.text.replace(/\n/g, ' ')) : who
    }
    case 'note':
      return t.say(
        t.note(step.participants.map(name).join(` ${t.and} `)),
        step.text.replace(/\n/g, ' '),
      )
    case 'activation':
      return step.active ? t.activate(name(step.participant)) : t.deactivate(name(step.participant))
    case 'block':
      return (
        <>
          {t.blocks[step.kind]}
          {step.sections.map((s, i) => (
            // eslint-disable-next-line @eslint-react/no-array-index-key -- sections have no ids
            <React.Fragment key={i}>
              {(s.label || i > 0) &&
                ` [${[i > 0 ? t.sections[step.kind] : '', s.label].filter(Boolean).join(' ')}]`}
              <StepList
                steps={s.steps}
                names={names}
                t={t}
                delta={delta}
                path={`${id}.${String(i)}.`}
              />
            </React.Fragment>
          ))}
        </>
      )
  }
}

/** The participant or step under a click, from the `data-id` the drawing carries. */
function pickedAt(event: React.MouseEvent): string | null {
  return event.target instanceof Element
    ? (event.target.closest('[data-id]')?.getAttribute('data-id') ?? null)
    : null
}

/** The drawing itself: lifelines, steps, and the participants at both ends. */
function SequenceSvg({
  layout,
  selected,
  onSelect,
  fit,
  t,
  tones,
}: {
  layout: SequenceLayout
  selected: readonly string[]
  onSelect: SequenceDiagramViewProps['onSelect']
  fit: boolean
  t: SequenceText
  tones: Tones
}) {
  const markers = `seq${React.useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const actor = layout.columns.some((c) => c.kind === 'actor')
  const picked = new Set(selected)
  const size = fit
    ? {
        viewBox: `0 0 ${String(layout.width)} ${String(layout.height)}`,
        width: '100%',
        height: '100%',
      }
    : { width: layout.width, height: layout.height, style: { minWidth: layout.width } }
  return (
    // A click is a shortcut to what the editor's step list picks with the keyboard.
    <svg
      aria-hidden
      {...size}
      // Centered when the box is wider than the drawing, like the other kinds on their canvas.
      className={cn('mx-auto block', onSelect && '[&_[data-id]]:cursor-pointer')}
      {...(onSelect
        ? {
            onClick: (e: React.MouseEvent) => {
              onSelect(pickedAt(e), e.ctrlKey || e.metaKey || e.shiftKey)
            },
          }
        : {})}
    >
      <SequenceMarkers prefix={markers} />
      {layout.columns.map((c) => (
        <line
          key={c.id}
          x1={c.x}
          x2={c.x}
          y1={layout.top}
          y2={layout.bottom}
          strokeDasharray="4 4"
          className="stroke-border-strong"
        />
      ))}
      {layout.items.map((item, i) => (
        // eslint-disable-next-line @eslint-react/no-array-index-key -- drawn in order; no ids
        <Item key={i} item={item} markers={markers} t={t} selected={picked} tones={tones} />
      ))}
      {layout.columns.map((c) => (
        <React.Fragment key={c.id}>
          {[0, layout.bottom].map((y) => (
            <Participant
              key={y}
              col={c}
              y={y}
              actor={actor}
              picked={picked.has(c.id)}
              tone={tones.get(c.id)}
            />
          ))}
        </React.Fragment>
      ))}
    </svg>
  )
}

function SequenceDiagramView({
  diagram,
  maxHeight,
  label,
  selected = [],
  onSelect,
  annotations,
  onAnnotationSelect,
  delta: deltaMarks,
  fit = false,
  contextActions,
  ref,
  className,
}: SequenceDiagramViewProps) {
  const all = useCoreloomI18n().messages
  const messages = all.diagram
  const t: SequenceText = { ...messages.sequence, say: messages.labelled }
  const layout = layoutSequence(diagram)
  const names = new Map(layout.columns.map((c) => [c.id, c.label]))
  const name = label ?? messages.kinds.sequence
  const drawn = layout.columns.length > 0
  const marks = annotationMap(annotations)
  const delta = useDeltaLayer(deltaMarks, false)
  const tones = sequenceTones(marks, delta)
  const style = { maxHeight, '--diagram-edge': 'var(--color-muted-foreground)' }
  if (fit)
    return (
      <div
        ref={ref}
        data-slot="sequence-diagram"
        role="img"
        aria-label={name}
        className={cn(
          'overflow-hidden rounded-lg border border-border bg-background p-2',
          className,
        )}
        style={{ ...style, height: maxHeight }}
      >
        {drawn && (
          <SequenceSvg layout={layout} selected={[]} onSelect={undefined} fit t={t} tones={tones} />
        )}
      </div>
    )
  const menu = sequenceMenu({
    diagram,
    contextActions,
    selection: { elements: [...selected], relations: [] },
    select: (next) => {
      onSelect?.(next.elements[0] ?? null, false)
    },
    messages: all,
  })
  return (
    <DiagramContextMenu {...menu}>
      <div
        ref={ref}
        data-slot="sequence-diagram"
        role="region"
        aria-label={name}
        // A focusable region, so keyboard users can scroll a wide diagram.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable content must be reachable
        tabIndex={0}
        className={cn(
          'overflow-auto rounded-lg border border-border bg-background outline-none focus-visible:ring-[3px] focus-visible:ring-ring',
          className,
        )}
        style={style}
      >
        {diagram.title && (
          <p className="px-4 pt-3 text-[13px] font-semibold text-foreground">{diagram.title}</p>
        )}
        {drawn ? (
          // The badges sit over the drawing, at the drawing's own coordinates.
          <div className="relative w-fit">
            <SequenceSvg
              layout={layout}
              selected={selected}
              onSelect={onSelect}
              fit={false}
              t={t}
              tones={tones}
            />
            <AnnotationContext value={{ onSelect: onAnnotationSelect }}>
              <SequenceAnnotations layout={layout} annotations={marks} />
            </AnnotationContext>
            <SequenceDelta layout={layout} marks={delta.elements} />
          </div>
        ) : (
          <p className="p-6 text-center text-[13px] text-muted-foreground">{messages.empty}</p>
        )}
        <div className="sr-only">
          <ParticipantChanges names={names} marks={delta.elements} t={delta.t} />
          <p>{t.steps}</p>
          <StepList steps={diagram.steps} names={names} t={t} delta={delta} />
        </div>
      </div>
    </DiagramContextMenu>
  )
}

export { SequenceDiagramView, type SequenceDiagramViewProps }
