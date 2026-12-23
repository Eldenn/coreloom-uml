// What the Design tab's four views decide by themselves: the address (view, search, filters, open
// item), which records the filters show, what a selection holds and the room left for it. Pure
// functions, kept apart from the screen so they run in Node unit tests. A project holds at most a
// few hundred records, all read at once, so filtering happens here and not in the API.
import { z } from 'zod'

import type { Decision, DesignModelFinding, Requirement } from '@/lib/design-records'
import type { VerdictValue } from '@/lib/requirement-review'

/**
 * Every category, `functional` first. The forms offer `functional` only while
 * `requirement-extraction` is on (`offeredCategories`); the API takes it whatever the flag.
 */
export const REQUIREMENT_CATEGORIES = [
  'functional',
  'performance',
  'availability',
  'security',
  'cost',
  'evolvability',
  'constraint',
] as const satisfies readonly Requirement['category'][]
export const REQUIREMENT_PRIORITIES = [
  'must',
  'should',
] as const satisfies readonly Requirement['priority'][]
export const DECISION_STATUSES = [
  'proposed',
  'accepted',
  'superseded',
] as const satisfies readonly Decision['status'][]

export const DESIGN_VIEWS = ['requirements', 'decisions', 'rules', 'review'] as const
export type DesignView = (typeof DESIGN_VIEWS)[number]

/** Where a requirement's current verdict stands; stale whatever its value. */
export const VERDICT_STATES = [
  'met',
  'partial',
  'not_met',
  'undecidable',
  'stale',
  'unjudged',
] as const satisfies readonly (VerdictValue | 'stale' | 'unjudged')[]
export type VerdictState = (typeof VERDICT_STATES)[number]

/**
 * The tab's part of the address. A value it does not know is dropped, so an old or a mistyped link
 * still opens the list. None of these names is another tab's (`view`, `section`, `requirement`…).
 */
export const designSearchSchema = z.object({
  list: z.enum(DESIGN_VIEWS).optional().catch(undefined),
  // Coerced: the router reads `?q=500` as a number.
  q: z.coerce.string().optional().catch(undefined),
  category: z.enum(REQUIREMENT_CATEGORIES).optional().catch(undefined),
  priority: z.enum(REQUIREMENT_PRIORITIES).optional().catch(undefined),
  /** A decision's status. */
  status: z.enum(DECISION_STATUSES).optional().catch(undefined),
  verdict: z.enum(VERDICT_STATES).optional().catch(undefined),
  /** The key of a business module of the code map. */
  module: z.string().optional().catch(undefined),
  /** The record open in the side sheet: a requirement, a decision or a rule, as the view says. */
  item: z.coerce.number().int().positive().optional().catch(undefined),
  /** Review: show what was marked done or dismissed too. */
  handled: z.boolean().optional().catch(undefined),
})
export type DesignSearch = z.infer<typeof designSearchSchema>

/** Every filter off, for a button that clears them. */
export const NO_FILTER = {
  q: undefined,
  category: undefined,
  priority: undefined,
  status: undefined,
  verdict: undefined,
  module: undefined,
} as const satisfies Partial<DesignSearch>

/** The view shown for the one asked: Requirements when there is none, or when it is off. */
export function visibleDesignView(
  asked: DesignView | undefined,
  flags: { rules: boolean },
): DesignView {
  if (asked === undefined || (asked === 'rules' && !flags.rules)) return 'requirements'
  return asked
}

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replaceAll('’', "'")
    .toLowerCase()

/** Whether every word of `query` is in one of the texts, whatever the accents and capitals. */
export function matchesText(query: string, ...texts: string[]): boolean {
  const words = plain(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const text = plain(texts.join('\n'))
  return words.every((word) => text.includes(word))
}

interface CurrentVerdict {
  requirementId: number
  verdict: VerdictValue
  stale: boolean
}

/** Where each judged requirement stands, by its id. */
export function verdictStates(verdicts: readonly CurrentVerdict[]): Map<number, VerdictState> {
  return new Map(
    verdicts.map((item) => [item.requirementId, item.stale ? 'stale' : item.verdict] as const),
  )
}

type Classified = Pick<Requirement, 'category' | 'priority'>

const inClass = (item: Classified, search: DesignSearch) =>
  (search.category === undefined || item.category === search.category) &&
  (search.priority === undefined || item.priority === search.priority)

/** The requirements the filters show; `states` is null while verdicts are off. */
export function filterRequirements<
  T extends Classified & Pick<Requirement, 'id' | 'statement' | 'measure'>,
>(
  items: readonly T[],
  search: DesignSearch,
  states: ReadonlyMap<number, VerdictState> | null,
): T[] {
  return items.filter(
    (item) =>
      inClass(item, search) &&
      (states === null ||
        search.verdict === undefined ||
        (states.get(item.id) ?? 'unjudged') === search.verdict) &&
      matchesText(search.q ?? '', item.statement, item.measure ?? ''),
  )
}

export function filterDecisions<T extends Pick<Decision, 'title' | 'status'>>(
  items: readonly T[],
  search: DesignSearch,
): T[] {
  return items.filter(
    (item) =>
      (search.status === undefined || item.status === search.status) &&
      matchesText(search.q ?? '', item.title),
  )
}

export function filterRules<
  T extends Classified & {
    statement: string
    moduleKey: string
    evidence: readonly { path: string }[]
  },
>(items: readonly T[], search: DesignSearch): T[] {
  return items.filter(
    (item) =>
      inClass(item, search) &&
      (search.module === undefined || item.moduleKey === search.module) &&
      matchesText(search.q ?? '', item.statement, ...item.evidence.map((place) => place.path)),
  )
}

/** The selection without what the list no longer shows: nobody acts on a row they cannot see. */
export function keepVisible(
  selected: ReadonlySet<number>,
  visible: readonly number[],
): ReadonlySet<number> {
  return new Set(visible.filter((id) => selected.has(id)))
}

/**
 * The selection after rows `from` to `to` are ticked (`on`) or unticked, in the order shown; only
 * `to` when there is no start, or when it is no longer shown.
 */
export function toggleRange(
  selected: ReadonlySet<number>,
  visible: readonly number[],
  range: { from: number | null; to: number },
  on: boolean,
): ReadonlySet<number> {
  const end = visible.indexOf(range.to)
  const start = range.from === null ? -1 : visible.indexOf(range.from)
  const ids =
    start === -1 || end === -1
      ? [range.to]
      : visible.slice(Math.min(start, end), Math.max(start, end) + 1)
  const next = new Set(selected)
  for (const id of ids) {
    if (on) next.add(id)
    else next.delete(id)
  }
  return next
}

/** What a checkbox for all of `ids` shows. */
export function checkedState(
  ids: readonly number[],
  selected: ReadonlySet<number>,
): boolean | 'indeterminate' {
  const count = ids.filter((id) => selected.has(id)).length
  if (count === 0) return false
  return count === ids.length ? true : 'indeterminate'
}

/** How many more records a project can hold. */
export const roomLeft = (held: number, limit: number): number => Math.max(0, limit - held)

/** How many to deselect for the selection to fit the room left; 0 when it fits. */
export const overRoom = (selected: number, room: number): number => Math.max(0, selected - room)

/** Whether a verdict asks something of the owner: not met, or judged on code that changed since. */
export const needsHandling = (verdict: Omit<CurrentVerdict, 'requirementId'>): boolean =>
  verdict.verdict !== 'met' || verdict.stale

/** What the Review view's counter says: open verdicts not met or stale, and open findings. */
export function reviewCount(
  verdicts: readonly (Omit<CurrentVerdict, 'requirementId'> &
    Pick<DesignModelFinding, 'resolution'>)[],
  findings: readonly Pick<DesignModelFinding, 'resolution'>[],
): number {
  const open = (item: Pick<DesignModelFinding, 'resolution'>) => item.resolution === 'open'
  return (
    verdicts.filter((item) => open(item) && needsHandling(item)).length +
    findings.filter(open).length
  )
}

const RESOLUTION_RANK = { open: 0, done: 1, dismissed: 2 } as const

/** What a group of the Review view shows: the open ones, then those handled when asked for. */
export function openFirst<T extends Pick<DesignModelFinding, 'resolution'>>(
  items: readonly T[],
  handled: boolean,
): T[] {
  return items
    .filter((item) => handled || item.resolution === 'open')
    .sort((a, b) => RESOLUTION_RANK[a.resolution] - RESOLUTION_RANK[b.resolution])
}
