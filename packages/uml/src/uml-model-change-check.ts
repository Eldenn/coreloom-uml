// The checks of a batch of proposed changes: in which order its changes apply (`orderChanges`,
// from the keys they name) and every reason to refuse it (`checkChangeSet`): the batch's own rules,
// what each change needs of the model when it applies, and the model's coherence rules
// (`checkModel`) on the model the batch would leave. The API and the web judge a proposal through
// these functions only.
import type { UmlSpec } from './uml.ts'
import {
  type ArchitectureModel,
  describeRelation,
  type ModelProblem,
  type ModelRelationRef,
  relationId,
} from './uml-model.ts'
import {
  applyChange,
  changeFingerprint,
  isNoOpChange,
  MODEL_CHANGE_LIMITS,
  type ModelChange,
  type ModelChangeOrigin,
  type ModelChangeProblem,
  type ModelViewChange,
  missingElementMessage,
  targetOf,
} from './uml-model-change.ts'
import {
  applyViewChange,
  MODEL_VIEW_FIT,
  type ModelViewFitTable,
  viewChangeProblem,
  viewParentProblem,
} from './uml-model-change-views.ts'
import { checkModel } from './uml-model-check.ts'

// ── Order ───────────────────────────────────────────────────────────────────────────────────────

/**
 * In which order a batch applies. `dependsOn[i]` lists the changes `i` needs first, by position;
 * `order` (when there is no cycle) is every position, each after what it needs.
 */
type ChangeOrder =
  | { ok: true; order: number[]; dependsOn: number[][] }
  | { ok: false; cycle: number[]; dependsOn: number[][] }

/** The element keys a change needs to exist when it applies. */
function keysNeeded(change: ModelChange): string[] {
  switch (change.op) {
    case 'create_element':
      return change.parentKey === undefined ? [] : [change.parentKey]
    case 'update_element':
      return typeof change.parentKey === 'string' ? [change.key, change.parentKey] : [change.key]
    case 'create_relation':
    case 'update_relation':
    case 'remove_relation':
      return [change.fromKey, change.toKey]
    case 'deprecate_element':
    case 'add_to_view':
    case 'remove_from_view':
    case 'link_code':
      return [change.key]
  }
}

/** The first `create_element` of each key, and the first `create_relation` of each relation. */
function creators(changes: readonly ModelChange[]) {
  const elements = new Map<string, number>()
  const relations = new Map<string, number>()
  for (const [i, change] of changes.entries()) {
    if (change.op === 'create_element' && !elements.has(change.key)) elements.set(change.key, i)
    if (change.op === 'create_relation') {
      const id = relationId(targetOf(change))
      if (!relations.has(id)) relations.set(id, i)
    }
  }
  return { elements, relations }
}

function dependencies(changes: readonly ModelChange[]): number[][] {
  const created = creators(changes)
  return changes.map((change, i) => {
    const needs = new Set<number>()
    for (const key of keysNeeded(change)) {
      const j = created.elements.get(key)
      if (j !== undefined && j !== i) needs.add(j)
    }
    if (change.op === 'update_relation' || change.op === 'remove_relation') {
      const j = created.relations.get(relationId(targetOf(change)))
      if (j !== undefined) needs.add(j)
    }
    return [...needs].sort((a, b) => a - b)
  })
}

/** Whether `start` reaches itself through `dependsOn`, among `among`. */
function onCycle(start: number, dependsOn: readonly number[][], among: ReadonlySet<number>) {
  const seen = new Set<number>()
  const stack = [...(dependsOn[start] ?? [])]
  while (stack.length) {
    const next = stack.pop() as number
    if (next === start) return true
    if (seen.has(next) || !among.has(next)) continue
    seen.add(next)
    stack.push(...(dependsOn[next] ?? []))
  }
  return false
}

/**
 * The order a batch applies in, from the keys its changes name: a change that names a key (a
 * parent, a relation end, the element it updates, deprecates, puts in a view or links to code)
 * needs the `create_element` of that key in the batch, and a change of a relation needs its
 * `create_relation`. Among the changes ready to apply, the one sent first goes first, so a batch
 * already in order keeps it. Changes that each need another first are a cycle: refused, with the
 * positions on it (not those that only wait for it).
 */
function orderChanges(changes: readonly ModelChange[]): ChangeOrder {
  const dependsOn = dependencies(changes)
  const placed = new Set<number>()
  const order: number[] = []
  while (order.length < changes.length) {
    const next = changes.findIndex(
      (_, i) => !placed.has(i) && (dependsOn[i] ?? []).every((j) => placed.has(j)),
    )
    if (next === -1) break
    placed.add(next)
    order.push(next)
  }
  if (order.length === changes.length) return { ok: true, order, dependsOn }
  const left = new Set([...changes.keys()].filter((i) => !placed.has(i)))
  return { ok: false, cycle: [...left].filter((i) => onCycle(i, dependsOn, left)), dependsOn }
}

// ── Check ───────────────────────────────────────────────────────────────────────────────────────

interface ChangeSetOptions {
  /** Who sends the batch; an agent cannot send `link_code`. Default: `agent`, the narrower. */
  origin?: ModelChangeOrigin
  /**
   * The views the batch's view operations name, by id, as stored. Without them, a view operation
   * is only checked for its element; the API passes the views of the project's linked
   * architectures, so an id it lacks is refused.
   */
  views?: ReadonlyMap<number, UmlSpec>
  /** Which views each kind of element is added to. Default: `MODEL_VIEW_FIT`. */
  fit?: ModelViewFitTable
}

/** What `checkChangeSet` found, with the model after the batch for the preview. */
interface ChangeSetCheck {
  /** Every reason to refuse the batch; empty when it can be stored. */
  problems: ModelChangeProblem[]
  /** The positions of the changes that do nothing (`isNoOpChange`, after the ones before). */
  noOps: number[]
  /** The order the batch applies in (the order sent when it holds a cycle). */
  order: number[]
  /** The changes each one needs first, by position (`orderChanges`). */
  dependsOn: number[][]
  /** The model after the batch (its refused changes left out). */
  model: ArchitectureModel
}

type Problem = Omit<ModelChangeProblem, 'index'>

/** The problem of change `index`, its message prefixed with where it is: `changes[1] (op): …`. */
function at(index: number, change: ModelChange, problem: Problem): ModelChangeProblem {
  return { ...problem, index, message: `changes[${index}] (${change.op}): ${problem.message}` }
}

/** The problems of the batch as a whole, and of each change before anything applies. */
function batchProblems(
  model: ArchitectureModel,
  changes: readonly ModelChange[],
  origin: ModelChangeOrigin,
): ModelChangeProblem[] {
  const out: ModelChangeProblem[] = []
  const fingerprints = new Map<string, number>()
  const keys = new Map(model.elements.map((e) => [e.key.toLowerCase(), e.key]))
  for (const [i, change] of changes.entries()) {
    if (origin === 'agent' && change.op === 'link_code')
      out.push(
        at(i, change, {
          code: 'op_not_allowed',
          key: change.key,
          message:
            'an agent cannot link an element to code: the owner does, from the element’s sheet.',
        }),
      )
    const fingerprint = changeFingerprint(change)
    const first = fingerprints.get(fingerprint)
    if (first !== undefined)
      out.push(
        at(i, change, {
          code: 'duplicate_change',
          ...('key' in change ? { key: change.key } : { relation: targetOf(change) }),
          message: `it repeats changes[${first}]: send it once.`,
        }),
      )
    else fingerprints.set(fingerprint, i)
    if (change.op !== 'create_element') continue
    const other = keys.get(change.key.toLowerCase())
    if (other !== undefined && other !== change.key)
      out.push(
        at(i, change, {
          code: 'key_case',
          key: change.key,
          message: `${change.key} differs from ${other} only by case: use ${other}, or pick another key.`,
        }),
      )
    else if (other === undefined) keys.set(change.key.toLowerCase(), change.key)
  }
  return out
}

const hasKey = (model: ArchitectureModel, key: string) => model.elements.some((e) => e.key === key)
const hasRelation = (model: ArchitectureModel, ref: ModelRelationRef) => {
  const id = relationId(ref)
  return model.relations.some((r) => relationId(r) === id)
}

/**
 * Why `change` cannot apply to `model` (the model after the changes before it), and whether it
 * is left out of the model after the batch (`skip`): a creation of what exists, a change of what
 * does not. A missing parent is reported but the element still applies, so the changes after it
 * are checked against it; a key that only a later change creates (a cycle) is not reported here.
 */
function preconditions(
  model: ArchitectureModel,
  change: ModelChange,
  createdInBatch: ReadonlySet<string>,
): { problems: Problem[]; skip: boolean } {
  const missing = (key: string) => !hasKey(model, key) && !createdInBatch.has(key)
  const parentMissing = (key: string, parent: string | null | undefined): Problem[] =>
    typeof parent === 'string' && missing(parent)
      ? [{ code: 'parent_missing', key, message: missingElementMessage(parent) }]
      : []
  const elementMissing = (key: string) => ({
    problems: [{ code: 'element_missing' as const, key, message: missingElementMessage(key) }],
    skip: true,
  })
  switch (change.op) {
    case 'create_element':
      if (hasKey(model, change.key))
        return {
          problems: [
            {
              code: 'duplicate_key',
              key: change.key,
              message: `${change.key} already exists in the model: change it with update_element, or pick another key.`,
            },
          ],
          skip: true,
        }
      return { problems: parentMissing(change.key, change.parentKey), skip: false }
    case 'update_element': {
      const target = model.elements.find((e) => e.key === change.key)
      if (!target) return elementMissing(change.key)
      if (change.status !== undefined && target.status === 'deprecated')
        return {
          problems: [
            {
              code: 'element_deprecated',
              key: change.key,
              message: `${change.key} is deprecated: only the owner brings it back, from its sheet. Leave its status out, or propose another element.`,
            },
          ],
          skip: true,
        }
      return { problems: parentMissing(change.key, change.parentKey), skip: false }
    }
    case 'deprecate_element':
    case 'add_to_view':
    case 'remove_from_view':
    case 'link_code':
      return hasKey(model, change.key) ? { problems: [], skip: false } : elementMissing(change.key)
    case 'create_relation': {
      const relation = targetOf(change)
      if (hasRelation(model, relation))
        return {
          problems: [
            {
              code: 'duplicate_relation',
              relation,
              message: `the model already holds ${describeRelation(relation)}: change it with update_relation.`,
            },
          ],
          skip: true,
        }
      const ends = [...new Set([change.fromKey, change.toKey])].filter((key) => !hasKey(model, key))
      const problems = ends.map((key) => ({
        code: 'relation_end_missing' as const,
        relation,
        message: missingElementMessage(key),
      }))
      return { problems, skip: problems.length > 0 }
    }
    case 'update_relation':
    case 'remove_relation': {
      const relation = targetOf(change)
      if (hasRelation(model, relation)) return { problems: [], skip: false }
      return {
        problems: [
          {
            code: 'relation_missing',
            relation,
            message: `the model holds no relation ${describeRelation(relation)}: read the relations with get_model.`,
          },
        ],
        skip: true,
      }
    }
  }
}

/**
 * One identity per model problem, to tell a new one from one the model already had. A problem of
 * the whole model (its size) has neither key nor relation: its message tells which bound.
 */
const problemId = (p: Pick<ModelChangeProblem, 'code' | 'key' | 'relation' | 'message'>) =>
  JSON.stringify([
    p.code,
    p.key ?? null,
    p.relation ? relationId(p.relation) : null,
    p.key === undefined && !p.relation ? p.message : null,
  ])

/** Where the changes of the batch were last applied: by element key and by relation. */
interface Touched {
  keys: Map<string, number>
  relations: Map<string, number>
}

/**
 * The position of the change a model problem comes from: the last change of its element or
 * relation; for an element no change touched (a child whose parent changed kind, an ancestor
 * drawn into a cycle), the last change of its parent.
 */
function sourceOf(problem: ModelProblem, touched: Touched, model: ArchitectureModel) {
  if (problem.relation) return touched.relations.get(relationId(problem.relation))
  if (problem.key === undefined) return undefined
  const own = touched.keys.get(problem.key)
  if (own !== undefined) return own
  const parent = model.elements.find((e) => e.key === problem.key)?.parentKey
  return parent === undefined ? undefined : touched.keys.get(parent)
}

/**
 * The model's rules the batch breaks: `checkModel`'s errors on the model after the batch that the
 * model before it did not have (what the model already broke is not the batch's doing), but those
 * a change's preconditions already reported, each named with the change it comes from. A size
 * problem names no change, and counts whenever the batch grows a model past its bound, even one
 * already past it.
 */
function modelProblems(
  before: ArchitectureModel,
  after: ArchitectureModel,
  changes: readonly ModelChange[],
  touched: Touched,
  reported: ReadonlySet<string>,
): ModelChangeProblem[] {
  const known = new Set(checkModel(before).map(problemId))
  const grew =
    after.elements.length > before.elements.length ||
    after.relations.length > before.relations.length
  const out: ModelChangeProblem[] = []
  for (const problem of checkModel(after)) {
    const id = problemId(problem)
    const ofWholeModel = problem.key === undefined && !problem.relation
    if (problem.severity !== 'error' || reported.has(id)) continue
    if (known.has(id) && !(ofWholeModel && grew)) continue
    const { severity: _severity, ...rest } = problem
    const index = sourceOf(problem, touched, after)
    const change = index === undefined ? undefined : changes[index]
    out.push(index === undefined || !change ? rest : at(index, change, rest))
  }
  return out
}

function touch(touched: Touched, change: ModelChange, index: number) {
  if ('key' in change) touched.keys.set(change.key, index)
  else touched.relations.set(relationId(targetOf(change)), index)
}

/**
 * Every reason to refuse a batch, in the order of its changes (those of the whole batch first):
 * - the batch's own rules: at least one change that does something (`empty_batch`), at most
 *   `MODEL_CHANGE_LIMITS.changesPerBatch` (`too_many_changes`, nothing else checked), no
 *   `link_code` from an agent (`op_not_allowed`), no operation twice (`duplicate_change`, same
 *   `changeFingerprint`), no new key that differs from another only by case (`key_case`), no
 *   cycle (`dependency_cycle`); there is no operation that deletes an element, changes a key or
 *   relabels a relation (`modelChangeSchema` has none to send);
 * - what each change needs when it applies, in `orderChanges`' order, on the model after the
 *   changes before it: its element or relation exists (or, for a creation, does not), its parent
 *   and relation ends exist, a status is never sent for a deprecated element
 *   (`element_deprecated`: only the owner brings one back), and a view operation fits its view
 *   (`viewChangeProblem`, when `views` are given; a view operation applies to a running copy of
 *   its view, and is checked again on the model the whole batch leaves);
 * - the model's rules (`checkModel`) on the model after the batch, for what the batch breaks: a
 *   parent of the right kind when there is one (a container or a component may have none), no
 *   cycle, unique keys and relations, both relation ends in the model, `MODEL_LIMITS`.
 * A no-op (`isNoOpChange`) is listed in `noOps` and checked no further. Each problem names the
 * position of its change and says what to do. Pure: same input, same output. It takes changes
 * already read: a batch as a source sent it goes through `checkProposal`, which refuses a secret
 * and reads it first, then calls this; this one alone serves a preview.
 */
function checkChangeSet(
  model: ArchitectureModel,
  changes: readonly ModelChange[],
  options: ChangeSetOptions = {},
): ChangeSetCheck {
  const { origin = 'agent', views, fit = MODEL_VIEW_FIT } = options
  const result = (problems: ModelChangeProblem[], rest: Partial<ChangeSetCheck> = {}) => ({
    problems,
    noOps: [],
    order: [...changes.keys()],
    dependsOn: changes.map(() => []),
    model,
    ...rest,
  })
  if (changes.length === 0)
    return result([{ code: 'empty_batch', message: 'The batch holds no change.' }])
  if (changes.length > MODEL_CHANGE_LIMITS.changesPerBatch)
    return result([
      {
        code: 'too_many_changes',
        message: `A batch holds at most ${MODEL_CHANGE_LIMITS.changesPerBatch} changes: split it.`,
      },
    ])

  const problems = batchProblems(model, changes, origin)
  const refused = new Set(
    problems
      .filter((p) => p.code === 'op_not_allowed' || p.code === 'duplicate_change')
      .map((p) => p.index),
  )
  const ordered = orderChanges(changes)
  if (!ordered.ok) {
    const names = ordered.cycle.map((i) => `changes[${i}]`).join(', ')
    for (const i of ordered.cycle)
      problems.push(
        at(i, changes[i] as ModelChange, {
          code: 'dependency_cycle',
          message: `${names} each need another of them first: break the cycle.`,
        }),
      )
  }
  const order = ordered.ok ? ordered.order : [...changes.keys()]

  const createdInBatch = new Set(changes.flatMap((c) => (c.op === 'create_element' ? [c.key] : [])))
  const touched: Touched = { keys: new Map(), relations: new Map() }
  const currentViews = new Map(views)
  const reported = new Set<string>()
  const noOps: number[] = []
  const applied: { index: number; change: ModelViewChange; view: UmlSpec }[] = []
  let state = model
  for (const i of order) {
    const change = changes[i] as ModelChange
    if (refused.has(i)) continue
    if (isNoOpChange(state, change, views ? currentViews : undefined)) {
      noOps.push(i)
      continue
    }
    const checked = preconditions(state, change, createdInBatch)
    for (const problem of checked.problems) {
      problems.push(at(i, change, problem))
      reported.add(problemId(problem))
    }
    if (checked.skip) continue
    if ((change.op === 'add_to_view' || change.op === 'remove_from_view') && views) {
      const view = currentViews.get(change.viewId)
      const problem: Problem | null = view
        ? viewChangeProblem(view, change, state, fit)
        : {
            code: 'view_missing',
            key: change.key,
            viewId: change.viewId,
            message: `View ${change.viewId} is not a view of this project linked to the model.`,
          }
      if (problem) problems.push(at(i, change, problem))
      else if (view) {
        applied.push({ index: i, change, view })
        currentViews.set(change.viewId, applyViewChange(view, change, state))
      }
      continue
    }
    state = applyChange(state, change)
    touch(touched, change, i)
  }
  // A view operation needs only its element's creation first, so a later change could move the
  // element out of where the view operation put it: a new parent in the model, or the parent's
  // boundary taken out of the view. Check each again on the model the whole batch leaves, and an
  // added element against its view as the whole batch leaves it.
  for (const { index, change, view } of applied) {
    const final = currentViews.get(change.viewId)
    const problem =
      viewChangeProblem(view, change, state, fit) ??
      (final ? viewParentProblem(final, change, state, fit) : null)
    if (problem)
      problems.push(
        at(index, change, { ...problem, message: `after the whole batch, ${problem.message}` }),
      )
  }
  problems.push(...modelProblems(model, state, changes, touched, reported))
  if (problems.length === 0 && noOps.length === changes.length)
    problems.push({
      code: 'empty_batch',
      message: 'Every change of the batch is already in the model: there is nothing to propose.',
    })
  problems.sort((a, b) => (a.index ?? -1) - (b.index ?? -1))
  return {
    problems,
    noOps: noOps.sort((a, b) => a - b),
    order,
    dependsOn: ordered.dependsOn,
    model: state,
  }
}

export {
  type ChangeOrder,
  type ChangeSetCheck,
  type ChangeSetOptions,
  checkChangeSet,
  orderChanges,
}
