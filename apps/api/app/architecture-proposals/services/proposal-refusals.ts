import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { ModelChange } from '@coreloom-uml/uml'
import { ProposalItemStatus } from '#app/architecture-proposals/constants/proposal'
import type ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import {
  boundTarget,
  currentFingerprintHash,
  keysOf,
  type ProjectModelState,
  relationSpecs,
  relationState,
} from '#app/architecture-proposals/services/proposal-state'

/*
 * The owner's refusals (`architecture_proposal_refusals`), one per project and fingerprint, kept
 * apart from the operations so that pruning ended proposals never lifts one. A refusal keeps the
 * same operation out of every later batch, from any source, until "Propose again" (O2), with one
 * bound: a refused update that only sends texts (an element's label, description or technology; a
 * relation's technology) blocks only while its target is as it was when refused, so an agent may
 * propose new texts once the element or the relation changed. Written and read under the
 * project's lock only.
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

type RefusalRow = {
  fingerprint_hash: string
  element_id: number | null
  element_revision: string | number | null
  relation_id: number | null
  relation_state: string | null
}

/**
 * Records the owner's refusal of `item` (replacing any of the same fingerprint), with the state
 * of its target when it only updates texts. `state` is the model as it is now, read under the
 * project's lock, and `siblings` the operations of its proposal. The refusal is recorded under
 * the item's fingerprint as the model names its elements now (`currentFingerprintHash`), which
 * becomes the item's own: one sent before an element it names existed (that element accepted
 * since, or made by hand) would otherwise name it by a key a later batch never hashes again.
 * "Propose again" lifts it by the item's fingerprint.
 */
export async function recordRefusal(
  item: ArchitectureProposalItem,
  siblings: readonly ArchitectureProposalItem[],
  state: ProjectModelState,
  trx: TransactionClientContract,
): Promise<void> {
  let condition: Omit<RefusalRow, 'fingerprint_hash'> = {
    element_id: null,
    element_revision: null,
    relation_id: null,
    relation_state: null,
  }
  if (isTextOnlyUpdate(item.change)) {
    const target = boundTarget(item, siblings, state)
    if (item.change.op === 'update_element' && target.elementId !== null) {
      const element = state.elements.find((candidate) => candidate.id === target.elementId)
      if (element)
        condition = { ...condition, element_id: element.id, element_revision: element.revision }
    }
    if (item.change.op === 'update_relation' && target.relationId !== null) {
      const spec = relationSpecs(state).get(target.relationId)
      if (spec)
        condition = {
          ...condition,
          relation_id: target.relationId,
          relation_state: relationState(spec),
        }
    }
  }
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
    ...condition,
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
 * Once `created` (an accepted `create_element`) made its element, records again under the
 * element's id the refusals of its proposal's operations that named it by key while it did not
 * exist (refused before it was accepted, still blocking): a later key change then never lifts
 * them. `siblings` are the operations of the proposal, `created` among them as accepted; `state`
 * is the model read after the creation, under the project's lock.
 */
export async function rekeyRefusals(
  created: ArchitectureProposalItem,
  siblings: readonly ArchitectureProposalItem[],
  state: ProjectModelState,
  trx: TransactionClientContract,
): Promise<void> {
  if (created.change.op !== 'create_element') return
  const key = created.change.key
  for (const sibling of siblings) {
    if (sibling.status !== ProposalItemStatus.Rejected || !sibling.blocksResend) continue
    if (Object.hasOwn(sibling.keyRefs, key) || !keysOf(sibling.change).includes(key)) continue
    if (currentFingerprintHash(sibling, siblings, state) === sibling.fingerprintHash) continue
    const recorded = await trx
      .from(TABLE)
      .where('project_id', sibling.projectId)
      .where('fingerprint_hash', sibling.fingerprintHash)
      .first()
    if (!recorded) continue
    await liftRefusal(sibling.projectId, sibling.fingerprintHash, trx)
    await recordRefusal(sibling, siblings, state, trx)
  }
}

/**
 * The fingerprints the owner refused in the project that still block: every refusal but a
 * text-only update's whose target changed since it was refused.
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
