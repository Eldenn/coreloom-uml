// What changed between two versions of one view, part by part: the elements added, removed,
// changed or moved, and the relations added, removed, changed or rewired. A pure function, so the
// milestones' comparison and anything else can list the same changes.
//
// Elements are matched by id, within one kind of diagram: a view whose kind changed is replaced
// whole. Relations have no id: one is the same relation when its ends and scope (a state
// transition's composite) are, preferring an identical one, then one with the same label, then one
// of the same kind, then the first: a relation that only changed its kind or its label is changed.
// Two edits between the same ends that share nothing (a message inserted before one that was
// reworded) can still be paired the wrong way round. An unmatched pair that keeps its kind, a
// label (an unnamed relation says too little to be followed) and one end is read as rewired.
// Notes and a sequence's notes, activations and blocks are not compared: only its participants
// and messages. Parts are named as `umlParts` names them, a message as a step; `words` names an
// unnamed element and a relation's kind in the reader's language (English and the model's ids by default).

import type { SequenceStep, UmlSpec } from './uml.ts'
import {
  oneLine,
  stepLabel,
  type UmlPartRole,
  umlElementNames,
  umlRelationLines,
} from './uml-parts.ts'

type UmlChangeKind = 'added' | 'removed' | 'changed' | 'moved' | 'rewired'

interface UmlChange {
  change: UmlChangeKind
  part: 'element' | 'relation' | 'step'
  /** The part as it is after (as it was, for a removal): `Payment`, `Order → Payment: pays`. */
  label: string
  /** What it was before, when that reads differently: an element's old name, a relation's old ends. */
  was?: string
}

/** The words a reader sees: an unnamed element's role, a relation's kind. */
interface UmlDeltaWords {
  role?: (role: UmlPartRole) => string
  kind?: (kind: string) => string
}

interface Element {
  id: string
  value: unknown
}

interface Relation {
  from: string
  to: string
  kind: string
  /** The composite state a transition belongs to; empty elsewhere. */
  scope: string
  label: string
  /** A sequence's message, which `umlParts` names as a step. */
  step?: SequenceStep
  /** The line that names it, as `umlParts` does. */
  line: string
  value: unknown
}

/** JSON with its keys sorted, so two equal values read the same whatever order their keys came in. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  )
}

type RawRelation = { from: string; to: string; kind?: string; label?: string; parent?: string }

const relation = (r: RawRelation, line: string): Relation => ({
  from: r.from,
  to: r.to,
  kind: r.kind ?? '',
  scope: r.parent ?? '',
  label: oneLine(r.label ?? ''),
  line,
  value: r,
})

function messages(steps: readonly SequenceStep[], name: (id: string) => string): Relation[] {
  return steps.flatMap((step): Relation[] => {
    if (step.type === 'message') {
      const r = { from: step.from, to: step.to, kind: step.arrow, label: step.text }
      return [{ ...relation(r, stepLabel(step, name)), step }]
    }
    if (step.type === 'block')
      return step.sections.flatMap((section) => messages(section.steps, name))
    return []
  })
}

/** Every relation of the diagram, each with the line `umlRelationLines` gives it, by index. */
function relationsOf(d: Exclude<UmlSpec, { kind: 'sequence' }>, words: UmlDeltaWords): Relation[] {
  const lines = umlRelationLines(d, words.role)
  const raw: readonly RawRelation[] = d.kind === 'state' ? d.transitions : d.relations
  return raw.map((r, i) => relation(r, lines[i] ?? `${r.from} → ${r.to}`))
}

function partsOf(
  d: UmlSpec | null,
  words: UmlDeltaWords,
): { elements: Element[]; relations: Relation[] } {
  const element = (e: { id: string }): Element => ({ id: e.id, value: e })
  if (!d) return { elements: [], relations: [] }
  switch (d.kind) {
    case 'class':
      return { elements: d.classes.map(element), relations: relationsOf(d, words) }
    case 'state':
      return { elements: d.states.map(element), relations: relationsOf(d, words) }
    case 'er':
      return { elements: d.entities.map(element), relations: relationsOf(d, words) }
    case 'sequence': {
      const names = umlElementNames(d, words.role)
      return {
        elements: d.participants.map(element),
        relations: messages(d.steps, (id) => names.get(id) ?? id),
      }
    }
    case 'c4':
      return {
        elements: [...(d.boundaries ?? []), ...d.elements].map(element),
        relations: relationsOf(d, words),
      }
    default:
      return { elements: d.elements.map(element), relations: relationsOf(d, words) }
  }
}

/** The frame an element sits in: its parent, namespace or boundary. Its position is relative to it. */
function frameOf(value: unknown): string {
  const e = value as { parent?: string; namespace?: string; boundary?: string }
  return `${e.parent ?? ''}\0${e.namespace ?? ''}\0${e.boundary ?? ''}`
}

const layoutOf = (d: UmlSpec | null) => (d && 'layout' in d ? (d.layout ?? {}) : {})

/** Names a diagram's elements as `umlParts` does; a relation carries its own line. */
function namer(d: UmlSpec | null, words: UmlDeltaWords) {
  const names = d ? umlElementNames(d, words.role) : new Map<string, string>()
  return {
    element: (e: Element) => names.get(e.id) ?? e.id,
    relation: (r: Relation) => r.line,
  }
}

const partOf = (r: Relation): UmlChange['part'] => (r.step ? 'step' : 'relation')

const relationKey = (r: Relation) => `${r.from}\0${r.to}\0${r.scope}`

/**
 * The relations of `after` paired with those of `before` by their key, the closest first. What is
 * left on either side is unpaired.
 */
function pairRelations(before: Relation[], after: Relation[]) {
  const left = new Map<string, Relation[]>()
  for (const r of before) {
    const same = left.get(relationKey(r))
    if (same) same.push(r)
    else left.set(relationKey(r), [r])
  }
  const paired = new Map<Relation, Relation>()
  // An identical one, then one with the same label, then one of the same kind, then any: a relation
  // that only changed its kind or its label is still the same relation.
  const take = (r: Relation, alike: (was: Relation) => boolean) => {
    const same = left.get(relationKey(r)) ?? []
    const i = same.findIndex(alike)
    const [was] = i === -1 ? [] : same.splice(i, 1)
    if (was) paired.set(r, was)
  }
  for (const r of after) take(r, (was) => canonical(was.value) === canonical(r.value))
  for (const r of after) if (!paired.has(r)) take(r, (was) => was.label === r.label)
  for (const r of after) if (!paired.has(r)) take(r, (was) => was.kind === r.kind)
  for (const r of after) if (!paired.has(r)) take(r, () => true)
  const kept = new Set(paired.values())
  // In the order of `before`, as the diagram had them.
  return { paired, removed: before.filter((r) => !kept.has(r)) }
}

/** A relation's line, with its kind when that is what changed and the line does not show it. */
function withKind(
  r: Relation,
  line: string,
  other: Relation,
  otherLine: string,
  kindName: (kind: string) => string,
) {
  return r.kind !== other.kind && line === otherLine && r.kind
    ? `${line} (${kindName(r.kind)})`
    : line
}

/**
 * The changes that turn `before` into `after`, elements first, each in its diagram's order. A side
 * without content (a view not drawn yet) has no part.
 */
function umlDelta(
  before: UmlSpec | null,
  after: UmlSpec | null,
  words: UmlDeltaWords = {},
): UmlChange[] {
  const old = partsOf(before, words)
  const now = partsOf(after, words)
  const oldName = namer(before, words)
  const nowName = namer(after, words)
  const kindName = words.kind ?? ((kind: string) => kind)

  // Another kind of diagram: none of its parts is one of the old ones, whatever its id.
  if (before && after && before.kind !== after.kind) {
    const elements = (change: 'added' | 'removed', labels: string[]) =>
      labels.map((label): UmlChange => ({ change, part: 'element', label }))
    const relations = (change: 'added' | 'removed', list: Relation[], name: typeof nowName) =>
      list.map((r): UmlChange => ({ change, part: partOf(r), label: name.relation(r) }))
    return [
      ...elements('added', now.elements.map(nowName.element)),
      ...elements('removed', old.elements.map(oldName.element)),
      ...relations('added', now.relations, nowName),
      ...relations('removed', old.relations, oldName),
    ]
  }

  const changes: UmlChange[] = []

  // Elements, by id.
  const oldById = new Map(old.elements.map((e) => [e.id, e]))
  const nowIds = new Set(now.elements.map((e) => e.id))
  const oldLayout = layoutOf(before)
  const nowLayout = layoutOf(after)
  for (const e of now.elements) {
    const label = nowName.element(e)
    const was = oldById.get(e.id)
    if (!was) {
      changes.push({ change: 'added', part: 'element', label })
      continue
    }
    if (canonical(was.value) !== canonical(e.value)) {
      const wasName = oldName.element(was)
      changes.push({
        change: 'changed',
        part: 'element',
        label,
        ...(wasName !== label ? { was: wasName } : {}),
      })
    }
    // Only a position chosen on both sides is compared: one laid out automatically is not known
    // here, so a first drag (or a position given back to the layout) is not a move.
    // A position is relative to the element's frame: in another frame, it says nothing of a move.
    const from = oldLayout[e.id]
    const to = nowLayout[e.id]
    const sameFrame = frameOf(was.value) === frameOf(e.value)
    if (sameFrame && from && to && (from.x !== to.x || from.y !== to.y))
      changes.push({ change: 'moved', part: 'element', label })
  }
  for (const e of old.elements)
    if (!nowIds.has(e.id))
      changes.push({ change: 'removed', part: 'element', label: oldName.element(e) })

  // Relations.
  const { paired, removed } = pairRelations(old.relations, now.relations)
  const added: Relation[] = []
  for (const r of now.relations) {
    const was = paired.get(r)
    if (!was) added.push(r)
    else if (canonical(was.value) !== canonical(r.value)) {
      const nowLine = nowName.relation(r)
      const oldLine = oldName.relation(was)
      const label = withKind(r, nowLine, was, oldLine, kindName)
      const wasLine = withKind(was, oldLine, r, nowLine, kindName)
      changes.push({
        change: 'changed',
        part: partOf(r),
        label,
        ...(wasLine !== label ? { was: wasLine } : {}),
      })
    }
  }
  for (const r of added) {
    const i = removed.findIndex(
      (was) =>
        was.kind === r.kind &&
        was.scope === r.scope &&
        was.label !== '' &&
        was.label === r.label &&
        (was.from === r.from || was.to === r.to),
    )
    const [was] = i === -1 ? [] : removed.splice(i, 1)
    changes.push(
      was
        ? {
            change: 'rewired',
            part: partOf(r),
            label: nowName.relation(r),
            was: oldName.relation(was),
          }
        : { change: 'added', part: partOf(r), label: nowName.relation(r) },
    )
  }
  for (const r of removed)
    changes.push({ change: 'removed', part: partOf(r), label: oldName.relation(r) })
  return changes
}

export { type UmlChange, type UmlChangeKind, type UmlDeltaWords, umlDelta }
