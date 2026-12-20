// What the "rules found in the code" screen decides by itself: which business modules a run reads
// by default, what the modules picked may cost at most, and how the rules proposed module after
// module are listed once each. Pure functions, kept apart from the hooks (`code-rule-passes.ts`)
// so they run in Node unit tests. The loop's own steps are `nextStep` (`requirement-review.ts`).
import { statementKey } from '@/lib/requirement-extraction'

/** A business module as `GET /projects/:id/requirement-reviews/rule-modules` lists it. */
export interface RuleModuleLike {
  key: string
  name: string
  readable: boolean
}

/**
 * The modules a run reads unless the owner picks others: every module with something to read
 * that this page has not read yet (`answered`), in the order the API lists them, at most `max`
 * (the passes the session has left).
 */
export function defaultModules(
  modules: readonly RuleModuleLike[],
  max: number,
  answered: ReadonlySet<string> = new Set(),
): string[] {
  return modules
    .filter((module) => module.readable && !answered.has(module.key))
    .slice(0, Math.max(0, max))
    .map((module) => module.key)
}

/**
 * The modules a run reads: those the owner picked (`null`: none picked yet, so the default), in
 * the API's order and never more than the passes the session has left.
 */
export function selectedModules(
  modules: readonly RuleModuleLike[],
  picked: readonly string[] | null,
  left: number,
  answered: ReadonlySet<string>,
): string[] {
  if (picked === null) return defaultModules(modules, left, answered)
  return orderedModules(modules, picked).slice(0, Math.max(0, left))
}

/**
 * The modules this page has read after one settled: a pass that answered (`next`) or passed the
 * module over (`skip`) counts it; a stop leaves it to read again.
 */
export function answeredAfter(
  answered: ReadonlySet<string>,
  moduleKey: string,
  action: string,
): Set<string> {
  const next = new Set(answered)
  if (action === 'next' || action === 'skip') next.add(moduleKey)
  return next
}

/**
 * The modules picked after the owner ticks (`on`) or unticks the module `key`: an unreadable
 * module, a key not listed, or one past `max` is never added.
 */
export function toggleModule(
  modules: readonly RuleModuleLike[],
  picked: readonly string[],
  change: { key: string; on: boolean },
  max: number,
): string[] {
  const { key, on } = change
  const chosen = new Set(picked)
  if (!on) chosen.delete(key)
  else if (chosen.size < max && modules.some((module) => module.key === key && module.readable))
    chosen.add(key)
  return orderedModules(modules, chosen)
}

/** The modules picked, in the order the API lists them: the order the passes run in. */
export function orderedModules(
  modules: readonly RuleModuleLike[],
  picked: ReadonlySet<string> | readonly string[],
): string[] {
  const chosen = picked instanceof Set ? picked : new Set(picked)
  return modules
    .filter((module) => module.readable && chosen.has(module.key))
    .map((module) => module.key)
}

/** The most `count` passes may use, from the bound of one: dollars (null unpriced) and tokens. */
export function passesCost(
  perCall: { inputTokens: number; outputTokens: number; usd: number | null },
  count: number,
): { usd: number | null; tokens: number } {
  return {
    usd: perCall.usd === null ? null : Math.round(perCall.usd * count * 1_000_000) / 1_000_000,
    tokens: (perCall.inputTokens + perCall.outputTokens) * count,
  }
}

/** A rule proposed by a pass, listed in this page only (never stored before it is accepted). */
export interface ListedRule<P extends { statement: string }> {
  /** Its statement, normalised (`statementKey`): one rule is listed once across modules. */
  key: string
  moduleKey: string
  proposal: P
}

/**
 * Adds the rules one module's pass proposed to those listed, skipping any whose statement was seen
 * in this run already (listed, dismissed or accepted), and counts the ones skipped.
 */
export function addRules<P extends { statement: string }>(
  listed: readonly ListedRule<P>[],
  seen: ReadonlySet<string>,
  moduleKey: string,
  incoming: readonly P[],
): { listed: ListedRule<P>[]; seen: Set<string>; repeated: number } {
  const next = [...listed]
  const keys = new Set(seen)
  let repeated = 0
  for (const proposal of incoming) {
    const key = statementKey(proposal.statement)
    if (key === '' || keys.has(key)) {
      repeated += 1
      continue
    }
    keys.add(key)
    next.push({ key, moduleKey, proposal })
  }
  return { listed: next, seen: keys, repeated }
}

/**
 * The rules listed, grouped by module in the order the API lists the modules; a module no longer
 * listed (a newer map) comes last under its key. Modules with no rule left are left out.
 */
export function rulesByModule<P extends { statement: string }>(
  listed: readonly ListedRule<P>[],
  modules: readonly { key: string; name: string }[],
): { key: string; name: string; rules: ListedRule<P>[] }[] {
  const groups = new Map<string, ListedRule<P>[]>()
  for (const rule of listed)
    groups.set(rule.moduleKey, [...(groups.get(rule.moduleKey) ?? []), rule])
  const known = modules
    .filter((module) => groups.has(module.key))
    .map((module) => ({ key: module.key, name: module.name, rules: groups.get(module.key) ?? [] }))
  const listedKeys = new Set(modules.map((module) => module.key))
  const others = [...groups.entries()]
    .filter(([key]) => !listedKeys.has(key))
    .map(([key, rules]) => ({ key, name: key, rules }))
  return [...known, ...others]
}

/** How many rules a pass's checks left out, all reasons together (evidence apart). */
export function droppedRules(dropped: {
  invalid: number
  filtered: number
  unanchored: number
  duplicate: number
  extra: number
}): number {
  return dropped.invalid + dropped.filtered + dropped.unanchored + dropped.duplicate + dropped.extra
}

/** A review session as the screen reads its spending (`RequirementReviewOutput`). */
export interface SessionSpending {
  capUsd: number | null
  capTokens: number | null
  spentUsd: number
  tokens: { input: number; cacheWrite: number; output: number }
}

/**
 * How many more passes the session's cap allows at worst, from the bound of one pass: what is
 * left of its cap in dollars (priced) or in tokens (a provider with no price table), never below 0.
 */
export function passesAffordable(
  session: SessionSpending,
  perCall: { inputTokens: number; outputTokens: number; usd: number | null },
): number {
  if (session.capUsd !== null && perCall.usd !== null && perCall.usd > 0)
    return Math.max(0, Math.floor((session.capUsd - session.spentUsd + 1e-9) / perCall.usd))
  const perCallTokens = perCall.inputTokens + perCall.outputTokens
  if (perCallTokens <= 0) return 0
  const { input, cacheWrite, output } = session.tokens
  const left = (session.capTokens ?? 0) - (input + cacheWrite + output)
  return Math.max(0, Math.floor(left / perCallTokens))
}

/** Why opening a session for a search was refused: the map's own state, else as for verdicts. */
export type SessionRefusal = 'no_map' | 'no_repository' | 'no_commit' | 'sandbox_unavailable'

const SESSION_REFUSALS = new Set<string>([
  'no_map',
  'no_repository',
  'no_commit',
  'sandbox_unavailable',
] satisfies SessionRefusal[])

/** The refusal of an opening that names the map's state, or null for any other answer. */
export function sessionRefusal(code: string | null): SessionRefusal | null {
  return code !== null && SESSION_REFUSALS.has(code) ? (code as SessionRefusal) : null
}
