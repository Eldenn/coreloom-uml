// What the "rules found in the code" screen decides by itself: which business modules a run reads
// by default, what the modules picked may cost at most, and how the stored proposals are grouped.
// Pure functions, kept apart from the hooks (`code-rule-passes.ts`) so they run in Node unit tests.

/** A business module as `GET /projects/:id/requirement-reviews/rule-modules` lists it. */
export interface RuleModuleLike {
  key: string
  name: string
  readable: boolean
}

/**
 * The modules a run reads unless the owner picks others: every module with something to read, in
 * the order the API lists them, at most `max` (what one run reads).
 */
export function defaultModules(modules: readonly RuleModuleLike[], max: number): string[] {
  return modules
    .filter((module) => module.readable)
    .slice(0, Math.max(0, max))
    .map((module) => module.key)
}

/**
 * The modules a run reads: those the owner picked (`null`: none picked yet, so the default), in
 * the API's order and never more than `max`.
 */
export function selectedModules(
  modules: readonly RuleModuleLike[],
  picked: readonly string[] | null,
  max: number,
): string[] {
  if (picked === null) return defaultModules(modules, max)
  return orderedModules(modules, picked).slice(0, Math.max(0, max))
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

/** The modules picked, in the order the API lists them: the order the run reads them in. */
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

/**
 * The stored proposals, grouped by module in the order the API lists the modules; a module no
 * longer listed (a newer map) comes last under its key. Modules with no proposal are left out.
 */
export function rulesByModule<P extends { moduleKey: string }>(
  proposals: readonly P[],
  modules: readonly { key: string; name: string }[],
): { key: string; name: string; rules: P[] }[] {
  const groups = new Map<string, P[]>()
  for (const rule of proposals)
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

/** Why a run could not start, when the API's refusal names it; null for any other answer. */
export type StartRefusal =
  | 'run_in_progress'
  | 'cap_below_call'
  | 'no_map'
  | 'no_repository'
  | 'no_commit'
  | 'nothing_to_judge'
  | 'proposals_full'

const START_REFUSALS = new Set<string>([
  'run_in_progress',
  'cap_below_call',
  'no_map',
  'no_repository',
  'no_commit',
  'nothing_to_judge',
  'proposals_full',
] satisfies StartRefusal[])

export function startRefusal(code: unknown): StartRefusal | null {
  return typeof code === 'string' && START_REFUSALS.has(code) ? (code as StartRefusal) : null
}
