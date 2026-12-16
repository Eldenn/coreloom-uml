import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { ModelChange } from '@coreloom-uml/uml'
import { ProposalItemStatus } from '#app/architecture-proposals/constants/proposal'
import type ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import {
  boundTarget,
  currentFingerprintHash,
  fingerprintVariants,
  keysOf,
  type ProjectModelState,
  relationIdOf,
  relationSpecs,
  relationState,
} from '#app/architecture-proposals/services/proposal-state'

/*
 * The owner's refusals (`architecture_proposal_refusals`), one per project and fingerprint, kept
 * apart from the operations so that pruning ended proposals never lifts one. A refusal keeps the
 * same operation out of every later batch, from any source, until "Propose again" (O2), with one
 * bound: a refused update that only sends texts (an element's label, description or technology; a
 * relation's technology) blocks only while its target is as it was when refused, so an agent may
 * propose new texts once the element or the relation changed. One refused before its target
 * existed is recorded with no condition, and gets the target's state as its condition when an
 * accepted creation of its proposal makes it (`rekeyRefusals`), or the first time a batch sends
 * the same update again once the target exists, whoever made it (`bindRefusals`, kept even when
 * that batch stores nothing). Until then it blocks, like a structural refusal. Written and read
 * under the project's lock only.
 */

const TABLE = 'architecture_proposal_refusals'

const ELEMENT_STRUCTURE = ['parentKey', 'status', 'external', 'shape'] as const
const RELATION_STRUCTURE = ['interaction'] as const

/** Whether an operation is an update that sends texts only, no structural value. */
export function isTextOnlyUpdate(change: ModelChange): boolean {
  if (change.op === 'update_element')
    return ELEMENT_STRUCTURE.every((field) => change[field] === undefined)
  if (change.op === 'update_relation')
    return RELATION_STRUCTURE.every((field) => change[field] === undefined)
  return false
}

type RefusalCondition = {
  element_id: number | null
  element_revision: string | number | null
  relation_id: number | null
  relation_state: string | null
}

type RefusalRow = RefusalCondition & { fingerprint_hash: string }

const NO_CONDITION: RefusalCondition = {
  element_id: null,
  element_revision: null,
  relation_id: null,
  relation_state: null,
}

const isBound = (row: RefusalCondition) => row.element_id !== null || row.relation_id !== null

type Target = { elementId: number | null; relationId: number | null }

/**
 * The condition of a refused text-only update whose target is `target` in `state`: the element's
 * revision, or the relation's state; `null` for any other operation, or a target not in `state`.
 */
function targetCondition(
  change: ModelChange,
  target: Target,
  state: ProjectModelState,
): RefusalCondition | null {
  if (!isTextOnlyUpdate(change)) return null
  if (change.op === 'update_element' && target.elementId !== null) {
    const element = state.elements.find((candidate) => candidate.id === target.elementId)
    if (element)
      return { ...NO_CONDITION, element_id: element.id, element_revision: element.revision }
  }
  if (change.op === 'update_relation' && target.relationId !== null) {
    const spec = relationSpecs(state).get(target.relationId)
    if (spec)
      return {
        ...NO_CONDITION,
        relation_id: target.relationId,
        relation_state: relationState(spec),
      }
  }
  return null
}

/** The target a change sent now names in `state`, by key or by its relation's ends and label. */
function targetInModel(change: ModelChange, state: ProjectModelState): Target {
  if (change.op === 'update_element')
    return {
      elementId: state.elements.find((element) => element.key === change.key)?.id ?? null,
      relationId: null,
    }
  if (change.op === 'update_relation')
    return { elementId: null, relationId: relationIdOf(state, change) }
  return { elementId: null, relationId: null }
}

/**
 * Records the owner's refusal of `item` (replacing any of the same fingerprint), with the state
 * of its target when it only updates texts (`kept` instead, when given: a condition the refusal
 * already had). `state` is the model as it is now, read under the project's lock, and `siblings`
 * the operations of its proposal. The refusal is recorded under the item's fingerprint as the
 * model names its elements now (`currentFingerprintHash`), which becomes the item's own: one sent
 * before an element it names existed (that element accepted since, or made by hand) would
 * otherwise name it by a key a later batch never hashes again. "Propose again" lifts it by the
 * item's fingerprint.
 */
export async function recordRefusal(
  item: ArchitectureProposalItem,
  siblings: readonly ArchitectureProposalItem[],
  state: ProjectModelState,
  trx: TransactionClientContract,
  kept?: RefusalCondition,
): Promise<void> {
  const condition =
    kept ?? targetCondition(item.change, boundTarget(item, siblings, state), state) ?? NO_CONDITION
  const fingerprint = currentFingerprintHash(item, siblings, state)
  if (fingerprint !== item.fingerprintHash) {
    item.useTransaction(trx)
    item.fingerprintHash = fingerprint
    await item.save()
  }
  await liftRefusal(item.projectId, fingerprint, trx)
  const now = new Date()
  await trx.table(TABLE).insert({
    project_id: item.projectId,
    fingerprint_hash: fingerprint,
    element_id: condition.element_id,
    element_revision: condition.element_revision,
    relation_id: condition.relation_id,
    relation_state: condition.relation_state,
    created_at: now,
    updated_at: now,
  })
}

/** "Propose again": the same operation may be sent again in the project. */
export async function liftRefusal(
  projectId: number,
  fingerprintHash: string,
  trx: TransactionClientContract,
): Promise<void> {
  await trx
    .from(TABLE)
    .where('project_id', projectId)
    .where('fingerprint_hash', fingerprintHash)
    .delete()
}

/**
 * Once `created` (an accepted `create_element` or `create_relation`) made its target, records
 * again the refusals of its proposal's operations that named it while it did not exist (refused
 * before it was accepted, still blocking), as `recordRefusal` would have had it existed then:
 * - an operation that names the new element by key is recorded under the element's id (its
 *   fingerprint moves), so a later key change never lifts it, and a text-only update of it gets
 *   the element's revision as its condition, unless it already has one (`bindRefusals` gave it
 *   one when the element, drawn by hand, was first seen: the creation is then a no-op);
 * - a text-only update of the new relation, recorded with no condition (its fingerprint names
 *   its ends, which existed, so it does not move), gets the relation's state as its condition.
 * `siblings` are the operations of the proposal, `created` among them as accepted; `state` is
 * the model read after the creation, under the project's lock.
 */
export async function rekeyRefusals(
  created: ArchitectureProposalItem,
  siblings: readonly ArchitectureProposalItem[],
  state: ProjectModelState,
  trx: TransactionClientContract,
): Promise<void> {
  const change = created.change
  if (change.op !== 'create_element' && change.op !== 'create_relation') return
  for (const sibling of siblings) {
    if (sibling.status !== ProposalItemStatus.Rejected || !sibling.blocksResend) continue
    const named =
      change.op === 'create_element'
        ? !Object.hasOwn(sibling.keyRefs, change.key) &&
          keysOf(sibling.change).includes(change.key) &&
          currentFingerprintHash(sibling, siblings, state) !== sibling.fingerprintHash
        : sibling.change.op === 'update_relation' &&
          isTextOnlyUpdate(sibling.change) &&
          created.relationId !== null &&
          boundTarget(sibling, siblings, state).relationId === created.relationId
    if (!named) continue
    const recorded: RefusalRow | null = await trx
      .from(TABLE)
      .where('project_id', sibling.projectId)
      .where('fingerprint_hash', sibling.fingerprintHash)
      .first()
    if (!recorded) continue
    // A relation's fingerprint does not move: only a refusal with no condition has to change.
    if (change.op === 'create_relation' && isBound(recorded)) continue
    await liftRefusal(sibling.projectId, sibling.fingerprintHash, trx)
    await recordRefusal(sibling, siblings, state, trx, isBound(recorded) ? recorded : undefined)
  }
}

/**
 * The lazy bind of the refusals recorded before their target existed: for each text-only update
 * of `changes` whose target is in `state`, the refusals of the same operation (its fingerprint,
 * with the elements it names by id or by key, `fingerprintVariants`) that still have no condition
 * get the target's state now as their condition. Their fingerprint stays: the refused item may
 * have been pruned, and "Propose again" lifts by the item's. A refusal with no condition matching
 * a text-only update can only be one refused while its target did not exist (a structural
 * operation never shares a text-only update's fingerprint), so the target in `state` is its first
 * sight. The caller holds the project's lock and read `state` under it. Answers how many refusals
 * were bound.
 */
export async function bindRefusals(
  projectId: number,
  changes: readonly ModelChange[],
  state: ProjectModelState,
  trx: TransactionClientContract,
): Promise<number> {
  const idByKey = new Map(state.elements.map((element) => [element.key, element.id]))
  let bound = 0
  for (const change of changes) {
    const condition = targetCondition(change, targetInModel(change, state), state)
    if (!condition) continue
    const updated = await trx
      .from(TABLE)
      .where('project_id', projectId)
      .whereIn('fingerprint_hash', fingerprintVariants(change, idByKey))
      .whereNull('element_id')
      .whereNull('relation_id')
      .update({ ...condition, updated_at: new Date() })
    bound += Number(updated)
  }
  return bound
}

/**
 * The fingerprints the owner refused in the project that still block: every refusal but a
 * text-only update's whose target changed since its condition was taken. A refusal with no
 * condition blocks (a structural operation's, or a text-only update's whose target has not been
 * seen yet: `bindRefusals` runs before a batch is judged).
 */
export async function blockingRefusals(
  projectId: number,
  state: ProjectModelState,
  trx: TransactionClientContract,
): Promise<Set<string>> {
  const rows: RefusalRow[] = await trx
    .from(TABLE)
    .where('project_id', projectId)
    .select('fingerprint_hash', 'element_id', 'element_revision', 'relation_id', 'relation_state')
  const revisionOf = new Map(state.elements.map((element) => [element.id, element.revision]))
  const specs = relationSpecs(state)
  const out = new Set<string>()
  for (const row of rows) {
    if (row.element_id !== null) {
      if (revisionOf.get(row.element_id) !== Number(row.element_revision)) continue
    } else if (row.relation_id !== null) {
      const spec = specs.get(row.relation_id)
      if (!spec || relationState(spec) !== row.relation_state) continue
    }
    out.add(row.fingerprint_hash)
  }
  return out
}
