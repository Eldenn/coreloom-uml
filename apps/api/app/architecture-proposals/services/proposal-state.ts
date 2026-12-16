import { createHash } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  type ArchitectureModel,
  changeFingerprint,
  type ModelChange,
  type ModelRelation as ModelRelationSpec,
  type UmlSpec,
} from '@coreloom-uml/uml'
import { DateTime } from 'luxon'
import {
  ENDED_PROPOSAL_STATUSES,
  PROPOSAL_LIMITS,
  ProposalItemStatus,
  ProposalStatus,
} from '#app/architecture-proposals/constants/proposal'
import type ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import Diagram from '#app/diagrams/models/diagram'
import { checkDiagramValue } from '#app/diagrams/services/diagram-content'
import type ModelElement from '#app/model/models/model-element'
import type ModelRelation from '#app/model/models/model-relation'
import { projectElements, projectRelations } from '#app/model/services/model-rows'
import { modelFromRows } from '#app/model/services/model-writes'
import type { WebhookProposalRef } from '#app/webhooks/services/webhook-payload'

/*
 * What the proposal services share: the project's model and linked views as a write reads them
 * under the project's lock, the keys an operation names, its fingerprint, and the end of a
 * proposal (its counts, `settled`, the oldest ended proposals pruned).
 */

/** The kinds of views the model links: only those take a view operation. */
const LINKED_VIEW_KINDS = ['c4', 'sequence'] as const

/** A view of a linked architecture of the project, its content as it reads. */
export type LinkedProjectView = { diagram: Diagram; content: UmlSpec }

/** The project's model as `packages/uml` reads it, from rows read in `trx`. */
export type ProjectModelState = {
  elements: ModelElement[]
  relations: ModelRelation[]
  model: ArchitectureModel
  /** The highest element revision, null for an empty model. */
  modelRevision: number | null
}

export async function readModelState(
  projectId: number,
  trx?: TransactionClientContract,
): Promise<ProjectModelState> {
  const elements = await projectElements(projectId, trx)
  const relations = await projectRelations(projectId, trx)
  const revision = elements.reduce((highest, element) => Math.max(highest, element.revision), 0)
  return {
    elements,
    relations,
    model: modelFromRows(elements, relations),
    modelRevision: elements.length ? revision : null,
  }
}

const relationRef = (fromKey: string, toKey: string, label: string) =>
  JSON.stringify([fromKey, toKey, label])

/** Each relation row of the model by id, as `packages/uml` reads it (its ends by key). */
export function relationSpecs(state: ProjectModelState): Map<number, ModelRelationSpec> {
  const keyOf = new Map(state.elements.map((element) => [element.id, element.key]))
  const specOf = new Map(
    state.model.relations.map((spec) => [relationRef(spec.fromKey, spec.toKey, spec.label), spec]),
  )
  const out = new Map<number, ModelRelationSpec>()
  for (const row of state.relations) {
    const from = keyOf.get(row.fromId)
    const to = keyOf.get(row.toId)
    const spec = from && to ? specOf.get(relationRef(from, to, row.label)) : undefined
    if (spec) out.set(row.id, spec)
  }
  return out
}

/** The id of the relation `(fromKey, toKey, label)` of the model, if there is one. */
export function relationIdOf(
  state: ProjectModelState,
  ref: { fromKey: string; toKey: string; label: string },
): number | null {
  const wanted = relationRef(ref.fromKey, ref.toKey, ref.label)
  for (const [id, spec] of relationSpecs(state)) {
    if (relationRef(spec.fromKey, spec.toKey, spec.label) === wanted) return id
  }
  return null
}

/** What a refused or proposed update of a relation compares: its label, technology, interaction. */
export function relationState(spec: ModelRelationSpec): string {
  return JSON.stringify([spec.label, spec.technology ?? null, spec.interaction ?? null])
}

/**
 * The C4 and sequence views of the project's architectures that are linked to the model
 * (`model_linked_at` set), by id, as stored; a view whose content no longer reads is left out.
 * The caller checked the owner's `architecture-model` flag.
 */
export async function linkedProjectViews(
  projectId: number,
  trx?: TransactionClientContract,
): Promise<Map<number, LinkedProjectView>> {
  const diagrams = await Diagram.query({ client: trx })
    .whereIn('architectureId', (architectures) =>
      architectures
        .from('architectures')
        .where('project_id', projectId)
        .whereNotNull('model_linked_at')
        .select('id'),
    )
    .whereIn('kind', [...LINKED_VIEW_KINDS])
    .orderBy('id', 'asc')
  const views = new Map<number, LinkedProjectView>()
  for (const diagram of diagrams) {
    const content = diagram.content && checkDiagramValue(diagram.content).diagram
    if (content) views.set(diagram.id, { diagram, content })
  }
  return views
}

/** The element keys an operation names, its own key first. */
export function keysOf(change: ModelChange): string[] {
  switch (change.op) {
    case 'create_element':
      return change.parentKey === undefined ? [change.key] : [change.key, change.parentKey]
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

/**
 * The operation with each key it names replaced by `rename(key)` (`undefined` keeps it). Only
 * keys move: everything else is the operation as stored.
 */
export function withKeys(change: ModelChange, rename: (key: string) => string): ModelChange {
  switch (change.op) {
    case 'create_element':
      return {
        ...change,
        key: rename(change.key),
        ...(change.parentKey === undefined ? {} : { parentKey: rename(change.parentKey) }),
      }
    case 'update_element':
      return {
        ...change,
        key: rename(change.key),
        ...(typeof change.parentKey === 'string' ? { parentKey: rename(change.parentKey) } : {}),
      }
    case 'create_relation':
    case 'update_relation':
    case 'remove_relation':
      return { ...change, fromKey: rename(change.fromKey), toKey: rename(change.toKey) }
    case 'deprecate_element':
    case 'add_to_view':
    case 'remove_from_view':
    case 'link_code':
      return { ...change, key: rename(change.key) }
  }
}

/**
 * sha256 (hex) of the operation's fingerprint (`changeFingerprint`), the elements of the model
 * named by id (`e:<id>`), so a key change by the owner does not lift a refusal.
 */
export function fingerprintHash(change: ModelChange, idByKey: ReadonlyMap<string, number>) {
  const fingerprint = changeFingerprint(change, {
    keyRef: (key) => {
      const id = idByKey.get(key)
      return id === undefined ? key : `e:${id}`
    },
  })
  return createHash('sha256').update(fingerprint, 'utf8').digest('hex')
}

/** The elements the accepted `create_element` operations among `siblings` made, by the key sent. */
export function createdElements(
  siblings: readonly ArchitectureProposalItem[],
): Map<string, number> {
  const created = new Map<string, number>()
  for (const sibling of siblings) {
    if (
      sibling.change.op === 'create_element' &&
      sibling.status === ProposalItemStatus.Accepted &&
      sibling.elementId !== null
    ) {
      created.set(sibling.change.key, sibling.elementId)
    }
  }
  return created
}

/**
 * The element each key a stored operation sent names now, by that key: the element it named at
 * the sending (`key_refs`), else the one an accepted `create_element` of its proposal made, else
 * the one that holds the key in the model now. A key that names none of them is left out. Ids,
 * not keys: a key the owner changed since still names the same element.
 */
function boundElements(
  item: Pick<ArchitectureProposalItem, 'change' | 'keyRefs'>,
  created: ReadonlyMap<string, number>,
  state: ProjectModelState,
): Map<string, number> {
  const idByKey = new Map(state.elements.map((element) => [element.key, element.id]))
  const bound = new Map<string, number>()
  for (const key of keysOf(item.change)) {
    const id = Object.hasOwn(item.keyRefs, key)
      ? item.keyRefs[key]
      : (created.get(key) ?? idByKey.get(key))
    if (id !== undefined) bound.set(key, id)
  }
  return bound
}

/**
 * The fingerprint of a stored operation as a batch sent now would have it: every element it
 * names that exists by now (`boundElements`) by id. The hash computed at the sending named an
 * element that did not exist yet by its key, so it stops matching once that element is made.
 */
export function currentFingerprintHash(
  item: Pick<ArchitectureProposalItem, 'change' | 'keyRefs'>,
  siblings: readonly ArchitectureProposalItem[],
  state: ProjectModelState,
): string {
  return fingerprintHash(item.change, boundElements(item, createdElements(siblings), state))
}

/**
 * Every fingerprint an operation sent now may have been stored under: its own (`fingerprintHash`
 * with `idByKey`, the model now), then the same with any of the elements it names by key instead
 * of by id, as a refusal recorded before they existed names them. At most four: an operation
 * names two elements at most.
 */
export function fingerprintVariants(
  change: ModelChange,
  idByKey: ReadonlyMap<string, number>,
): string[] {
  const named = [...new Set(keysOf(change))].filter((key) => idByKey.has(key))
  const variants: string[] = []
  for (let mask = 0; mask < 1 << named.length; mask++) {
    const ids = new Map<string, number>()
    named.forEach((key, index) => {
      if (!(mask & (1 << index))) ids.set(key, idByKey.get(key) as number)
    })
    variants.push(fingerprintHash(change, ids))
  }
  return variants
}

/**
 * The target of a stored operation as the model holds it now: for an operation on an element
 * (an update, a deprecation, a view operation, a code link), the element its key is bound to
 * (`boundElements`: `key_refs`, then an accepted creation of its proposal, then the model); for
 * an update or a removal of a relation, the relation between the elements its ends are bound to;
 * else the target set at the sending (`item.elementId`, `item.relationId`, set only when it
 * existed then); `null` without one. A creation has no target before it is accepted.
 */
export function boundTarget(
  item: Pick<ArchitectureProposalItem, 'change' | 'keyRefs' | 'elementId' | 'relationId'>,
  siblings: readonly ArchitectureProposalItem[],
  state: ProjectModelState,
): { elementId: number | null; relationId: number | null } {
  const bound = boundElements(item, createdElements(siblings), state)
  const change = item.change
  if (
    change.op === 'update_element' ||
    change.op === 'deprecate_element' ||
    change.op === 'add_to_view' ||
    change.op === 'remove_from_view' ||
    change.op === 'link_code'
  )
    return { elementId: bound.get(change.key) ?? item.elementId, relationId: null }
  if (change.op === 'update_relation' || change.op === 'remove_relation') {
    const keyOf = new Map(state.elements.map((element) => [element.id, element.key]))
    const keyNow = (key: string) => {
      const id = bound.get(key)
      return (id !== undefined && keyOf.get(id)) || key
    }
    const ref = {
      fromKey: keyNow(change.fromKey),
      toKey: keyNow(change.toKey),
      label: change.label,
    }
    return { elementId: null, relationId: relationIdOf(state, ref) ?? item.relationId }
  }
  return { elementId: null, relationId: null }
}

/** How many operations of a proposal stand where. */
export function itemCounts(
  items: readonly Pick<ArchitectureProposalItem, 'status'>[],
): Record<ProposalItemStatus, number> {
  const counts: Record<ProposalItemStatus, number> = {
    pending: 0,
    accepted: 0,
    rejected: 0,
    stale: 0,
    failed: 0,
  }
  for (const item of items) counts[item.status]++
  return counts
}

/** The proposal as a webhook body names it: ids, enums and counts. */
export async function webhookProposalRef(
  proposal: ArchitectureProposal,
  client?: TransactionClientContract,
): Promise<WebhookProposalRef> {
  const items = await ArchitectureProposalItem.query({ client })
    .where('architectureProposalId', proposal.id)
    .select('status')
  return {
    id: proposal.id,
    origin: proposal.origin,
    status: proposal.status,
    counts: itemCounts(items),
  }
}

/**
 * Deletes the oldest ended proposals of the project past `PROPOSAL_LIMITS.settledKept` (their
 * operations go with them). The owner's refusals are kept apart (`proposal-refusals.ts`): pruning
 * never lifts one. `keep` (the proposal that just ended) is never deleted: a gesture answers it, and
 * the webhook tells it.
 */
export async function pruneEndedProposals(
  projectId: number,
  trx: TransactionClientContract,
  keep?: number,
) {
  const query = trx.from('architecture_proposals').whereIn(
    'id',
    trx
      .from('architecture_proposals')
      .where('project_id', projectId)
      .whereIn('status', [...ENDED_PROPOSAL_STATUSES])
      .orderBy('settled_at', 'desc')
      .orderBy('id', 'desc')
      .offset(PROPOSAL_LIMITS.settledKept)
      .select('id'),
  )
  if (keep !== undefined) query.whereNot('id', keep)
  await query.delete()
}

/**
 * Settles the proposal once none of its operations is pending, and prunes the project's ended
 * proposals; true when it settled now.
 */
export async function settleIfDone(
  proposal: ArchitectureProposal,
  trx: TransactionClientContract,
): Promise<boolean> {
  if (proposal.status !== ProposalStatus.Pending) return false
  const pending = await ArchitectureProposalItem.query({ client: trx })
    .where('architectureProposalId', proposal.id)
    .where('status', ProposalItemStatus.Pending)
    .first()
  if (pending) return false
  proposal.useTransaction(trx)
  proposal.status = ProposalStatus.Settled
  proposal.settledAt = proposal.settledAt ?? DateTime.now()
  await proposal.save()
  await pruneEndedProposals(proposal.projectId, trx, proposal.id)
  return true
}
