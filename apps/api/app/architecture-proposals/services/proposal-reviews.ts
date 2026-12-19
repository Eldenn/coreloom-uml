import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  applyViewChange,
  checkChangeSet,
  keepLayout,
  type ModelChange,
  type ModelChangeOf,
  type ModelRelation as ModelRelationSpec,
  ModelRemoveError,
  modelChangeSchema,
  removeElementFromView,
  secretLikeInput,
  type UmlProblem,
  type UmlSpec,
} from '@coreloom-uml/uml'
import { DateTime } from 'luxon'
import {
  LinkCodeProblemCode,
  ProposalItemFailure,
  ProposalItemStatus,
  ProposalStatus,
} from '#app/architecture-proposals/constants/proposal'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import ArchitectureProposalItem, {
  type ProposalItemProblem,
} from '#app/architecture-proposals/models/architecture-proposal-item'
import {
  liftRefusal,
  recordRefusal,
  rekeyRefusals,
} from '#app/architecture-proposals/services/proposal-refusals'
import {
  boundTarget,
  createdElements,
  fingerprintHash,
  type ProjectModelState,
  readModelState,
  relationIdOf,
  relationSpecs,
  relationState,
  settleIfDone,
  webhookProposalRef,
  withKeys,
} from '#app/architecture-proposals/services/proposal-state'
import { NOT_LINKED_MESSAGE } from '#app/architecture-proposals/services/proposal-writes'
import Architecture from '#app/architectures/models/architecture'
import Diagram from '#app/diagrams/models/diagram'
import { checkDiagramValue } from '#app/diagrams/services/diagram-content'
import { touchArchitecture } from '#app/diagrams/services/owned-diagram'
import { addElementCodeLink, type CodeLinkAddResult } from '#app/model/services/element-code-links'
import { syncView } from '#app/model/services/linked-views'
import {
  createElement,
  createRelation,
  type ElementChanges,
  type ModelWriteResult,
  type RelationChanges,
  updateElement,
  updateRelation,
} from '#app/model/services/model-writes'
import { indexViews } from '#app/model/services/view-index'
import { deleteRelationEverywhere } from '#app/model/services/view-rewrites'
import Project from '#app/projects/models/project'
import { WebhookEvent } from '#app/webhooks/constants/webhooks'
import { emitWebhookEvent } from '#app/webhooks/services/webhook-events'

/*
 * The owner's review of a proposal, one operation at a time (there is no "accept all"). Each
 * gesture runs in one transaction under the locks of every write under the model, in their order:
 * the project row, then the item and its proposal, then, for a view operation, its architecture
 * and its view. An accepted operation writes the model only through `model-writes.ts` (a
 * relation's removal through `deleteRelationEverywhere`, which takes it out of the linked views
 * that draw it) and a view only with `syncView` and `indexViews` in the same transaction; a code
 * link only through `element-code-links.ts`. An
 * operation whose target changed since the sending turns `stale` and writes nothing; one that can
 * no longer apply turns `failed`. When the last pending operation of a proposal is decided, the
 * proposal settles and the project's webhooks are told, once the transaction has committed.
 */

/** What one gesture decided, with the proposal as it now is. */
type Decided = {
  item: ArchitectureProposalItem
  proposal: ArchitectureProposal
  /** The proposal settled with this gesture. */
  settled: boolean
}

export type AcceptOutcome =
  | ({ outcome: 'accepted' } & Decided)
  /** Its target changed since the sending: stored `stale`, nothing written. */
  | ({ outcome: 'stale' } & Decided)
  /** It could not apply: stored `failed` with why, nothing written. */
  | ({ outcome: 'failed' } & Decided)
  | { outcome: 'not_found' }
  | { outcome: 'not_pending'; item: ArchitectureProposalItem }
  /** Operations it needs are not accepted yet: their positions in the batch. */
  | { outcome: 'depends_on'; item: ArchitectureProposalItem; positions: number[] }

export type RejectOutcome =
  | ({ outcome: 'rejected'; cascaded: number[] } & Decided)
  | { outcome: 'not_found' }
  | { outcome: 'not_pending'; item: ArchitectureProposalItem }

type Applied =
  | { status: typeof ProposalItemStatus.Accepted }
  | { status: typeof ProposalItemStatus.Stale }
  | {
      status: typeof ProposalItemStatus.Failed
      failure: ProposalItemFailure
      problems: ProposalItemProblem[]
    }

const ACCEPTED: Applied = { status: ProposalItemStatus.Accepted }
const STALE: Applied = { status: ProposalItemStatus.Stale }
const failed = (failure: ProposalItemFailure, problems: ProposalItemProblem[] = []): Applied => ({
  status: ProposalItemStatus.Failed,
  failure,
  problems,
})
const NOT_FOUND = failed(ProposalItemFailure.NotFound, [
  { code: 'target_missing', message: 'What this operation changes is no longer in the project.' },
])
/** A code link refused (`addElementCodeLink`): why, as an operation's failure. */
function linkCodeFailure(result: Exclude<CodeLinkAddResult, { ok: true }>): Applied {
  switch (result.reason) {
    case 'not_found':
      return NOT_FOUND
    case 'held':
      return failed(ProposalItemFailure.Conflict, [
        { code: LinkCodeProblemCode.PatternHeld, message: result.message },
      ])
    case 'full':
      return failed(ProposalItemFailure.Conflict, [
        { code: LinkCodeProblemCode.LinksFull, message: result.message },
      ])
    case 'prefix':
      return failed(ProposalItemFailure.Invalid, [
        { code: LinkCodeProblemCode.UnsupportedMatch, message: result.message },
      ])
    case 'invalid':
      return failed(ProposalItemFailure.Invalid, [
        { code: LinkCodeProblemCode.InvalidPattern, message: result.message },
      ])
  }
}

/** A model write refused: why, as an operation's failure. */
function writeFailure(result: Exclude<ModelWriteResult<unknown>, { ok: true }>): Applied {
  if (result.reason === 'invalid') return failed(ProposalItemFailure.Invalid, result.problems)
  if (result.reason === 'full')
    return failed(ProposalItemFailure.Conflict, [
      { code: 'model_full', message: 'The model holds as many elements or relations as it may.' },
    ])
  return NOT_FOUND
}

/** A locked view of a linked architecture of the project, for a view operation. */
type LockedView = { architecture: Architecture; diagram: Diagram; content: UmlSpec }

/**
 * Locks the view's architecture, then the view (the order of every write under the model, the
 * project being locked already), and checks it can still take the operation: its architecture
 * is still linked in this project, and nobody else wrote it since the sending (every version
 * after `base` was written by an accepted operation of the same proposal: a batch with two
 * operations on one view, or a relation's removal that rewrote it, is not stale for that).
 */
async function lockView(
  project: Project,
  item: ArchitectureProposalItem,
  siblings: readonly ArchitectureProposalItem[],
  trx: TransactionClientContract,
): Promise<LockedView | Applied> {
  if (item.diagramId === null || item.base === null) return NOT_FOUND
  const found = await Diagram.query({ client: trx })
    .where('id', item.diagramId)
    .select('id', 'architectureId')
    .first()
  if (!found) return NOT_FOUND
  const architecture = await Architecture.query({ client: trx })
    .where('id', found.architectureId)
    .forUpdate()
    .first()
  if (!architecture) return NOT_FOUND
  if (architecture.projectId !== project.id || architecture.modelLinkedAt === null) {
    return failed(ProposalItemFailure.Conflict, [
      { code: 'view_not_linked', message: NOT_LINKED_MESSAGE },
    ])
  }
  const diagram = await Diagram.query({ client: trx })
    .where('id', item.diagramId)
    .forUpdate()
    .first()
  if (!diagram) return NOT_FOUND
  if (!onlyOwnWrites(diagram.id, item.base, diagram.version, siblings)) return STALE
  const content = diagram.content && checkDiagramValue(diagram.content).diagram
  if (!content) {
    return failed(ProposalItemFailure.Invalid, [
      { code: 'view_unreadable', message: 'This view no longer reads: save it again first.' },
    ])
  }
  return { architecture, diagram, content }
}

/** Whether every version of the view after `base`, up to `current`, was written by `siblings`. */
function onlyOwnWrites(
  diagramId: number,
  base: number,
  current: number,
  siblings: readonly ArchitectureProposalItem[],
): boolean {
  if (current === base) return true
  const written = new Set(
    siblings.flatMap((sibling) =>
      sibling.status === ProposalItemStatus.Accepted
        ? sibling.writtenViews.filter((w) => w.diagramId === diagramId).map((w) => w.version)
        : [],
    ),
  )
  if (current < base || current - base > written.size) return false
  for (let version = base + 1; version <= current; version++) {
    if (!written.has(version)) return false
  }
  return true
}

/**
 * The operation with the keys it names read as the model names them now: a key that named an
 * element at the sending (`key_refs`), or one an accepted `create_element` of the same proposal
 * made, is that element's key today, so a key the owner changed since does not break it. `null`
 * when one of those elements is gone.
 */
function resolveKeys(
  item: ArchitectureProposalItem,
  siblings: readonly ArchitectureProposalItem[],
  state: ProjectModelState,
): ModelChange | null {
  const byId = new Map(state.elements.map((element) => [element.id, element]))
  const created = createdElements(siblings)
  let missing = false
  const resolved = withKeys(item.change, (key) => {
    const id = Object.hasOwn(item.keyRefs, key) ? item.keyRefs[key] : created.get(key)
    if (id === undefined) return key
    const element = byId.get(id)
    if (!element) missing = true
    return element?.key ?? key
  })
  return missing ? null : resolved
}

/** Whether the target of an element or relation operation changed since the sending. */
function targetChanged(item: ArchitectureProposalItem, state: ProjectModelState): Applied | null {
  switch (item.change.op) {
    case 'update_element':
    case 'deprecate_element': {
      const element = state.elements.find((candidate) => candidate.id === item.elementId)
      if (!element) return NOT_FOUND
      return element.revision === item.base ? null : STALE
    }
    case 'update_relation':
    case 'remove_relation': {
      // Relations carry no revision: the relation as it was sent is compared field by field.
      if (item.relationId === null) return NOT_FOUND
      const now = relationSpecs(state).get(item.relationId)
      if (!now) return NOT_FOUND
      const before = item.before as ModelRelationSpec | null
      return before && relationState(before) === relationState(now) ? null : STALE
    }
    default:
      return null
  }
}

/**
 * Writes a view operation's view: checked, synced into the model, `version + 1`, indexed; the
 * version it wrote is recorded on the item.
 */
async function writeView(
  project: Project,
  item: ArchitectureProposalItem,
  view: LockedView,
  after: UmlSpec,
  trx: TransactionClientContract,
): Promise<Applied> {
  const checked = checkDiagramValue(after)
  if (!checked.diagram) return failed(ProposalItemFailure.Invalid, checked.problems.map(umlProblem))
  const synced = await syncView(project, { view: checked.diagram, base: view.content }, trx)
  if (!synced.ok) return failed(ProposalItemFailure.Invalid, synced.problems)
  view.diagram.useTransaction(trx)
  view.diagram.content = checked.diagram
  view.diagram.version += 1
  await view.diagram.save()
  await indexViews(project.id, [view.diagram], trx)
  await touchArchitecture(view.architecture)
  item.writtenViews = [{ diagramId: view.diagram.id, version: view.diagram.version }]
  return ACCEPTED
}

const umlProblem = (problem: UmlProblem): ProposalItemProblem => ({
  code: problem.code,
  message: problem.text ?? 'This view would not pass the diagram schema.',
})

/** The element of the model of that key, as a row. */
const rowOf = (state: ProjectModelState, key: string | null | undefined) =>
  typeof key === 'string' ? state.elements.find((element) => element.key === key) : undefined

/** The fields an `update_element` sends, as `model-writes.ts` takes them. */
function elementChanges(
  change: ModelChangeOf<'update_element'>,
  state: ProjectModelState,
): ElementChanges | null {
  const changes: ElementChanges = {}
  if (change.label !== undefined) changes.label = change.label
  if (change.description !== undefined) changes.description = change.description
  if (change.technology !== undefined) changes.technology = change.technology
  if (change.external !== undefined) changes.external = change.external
  if (change.shape !== undefined) changes.shape = change.shape
  if (change.status !== undefined) changes.status = change.status
  if (change.parentKey === null) changes.parentId = null
  else if (change.parentKey !== undefined) {
    const parent = rowOf(state, change.parentKey)
    if (!parent) return null
    changes.parentId = parent.id
  }
  return changes
}

/** Applies a checked, resolved operation; records what it created on the item. */
async function write(
  project: Project,
  item: ArchitectureProposalItem,
  change: ModelChange,
  state: ProjectModelState,
  view: LockedView | null,
  trx: TransactionClientContract,
): Promise<Applied> {
  switch (change.op) {
    case 'create_element': {
      const parent = change.parentKey === undefined ? null : rowOf(state, change.parentKey)
      if (parent === undefined) return NOT_FOUND
      const result = await createElement(
        project,
        {
          key: change.key,
          kind: change.kind,
          parentId: parent?.id ?? null,
          label: change.label,
          description: change.description ?? null,
          technology: change.technology ?? null,
          external: change.external ?? false,
          shape: change.shape ?? null,
          status: change.status ?? 'current',
        },
        trx,
      )
      if (!result.ok) return writeFailure(result)
      item.elementId = result.value.id
      return ACCEPTED
    }
    case 'update_element':
    case 'deprecate_element': {
      const element = rowOf(state, change.key)
      if (!element) return NOT_FOUND
      const changes: ElementChanges | null =
        change.op === 'deprecate_element' ? { status: 'deprecated' } : elementChanges(change, state)
      if (!changes) return NOT_FOUND
      const result = await updateElement(project, element.id, changes, trx)
      return result.ok ? ACCEPTED : writeFailure(result)
    }
    case 'create_relation': {
      const from = rowOf(state, change.fromKey)
      const to = rowOf(state, change.toKey)
      if (!from || !to) return NOT_FOUND
      const result = await createRelation(
        project,
        {
          fromId: from.id,
          toId: to.id,
          label: change.label,
          technology: change.technology ?? null,
          interaction: change.interaction ?? null,
        },
        trx,
      )
      if (!result.ok) return writeFailure(result)
      item.relationId = result.value.id
      return ACCEPTED
    }
    case 'update_relation': {
      if (item.relationId === null) return NOT_FOUND
      // Never the label: it is the relation's identity.
      const changes: RelationChanges = {}
      if (change.technology !== undefined) changes.technology = change.technology
      if (change.interaction !== undefined) changes.interaction = change.interaction
      const result = await updateRelation(project, item.relationId, changes, trx)
      return result.ok ? ACCEPTED : writeFailure(result)
    }
    case 'remove_relation': {
      if (item.relationId === null) return NOT_FOUND
      // Out of the linked views that draw it too, or their next save would bring it back.
      const result = await deleteRelationEverywhere(project, item.relationId, trx)
      if (result.ok) {
        item.writtenViews = result.views.map((view) => ({
          diagramId: view.id,
          version: view.version,
        }))
        return ACCEPTED
      }
      if (result.reason === 'invalid_view') {
        return failed(ProposalItemFailure.Invalid, result.problems.map(umlProblem))
      }
      if (result.reason === 'in_use') return failed(ProposalItemFailure.Conflict)
      return writeFailure(result)
    }
    case 'add_to_view': {
      if (!view) return NOT_FOUND
      const after = applyViewChange(view.content, change, state.model)
      // The new box gets no position: the editor places it; the others keep theirs.
      return writeView(project, item, view, keepLayout(view.content, after, false).diagram, trx)
    }
    case 'remove_from_view': {
      if (!view) return NOT_FOUND
      const element = state.model.elements.find((candidate) => candidate.key === change.key)
      if (!element) return NOT_FOUND
      try {
        // Removing a box from a view never changes the model.
        return await writeView(
          project,
          item,
          view,
          removeElementFromView(view.content, element),
          trx,
        )
      } catch (error) {
        if (!(error instanceof ModelRemoveError)) throw error
        return failed(ProposalItemFailure.Conflict, [
          {
            code: 'participant_in_use',
            message:
              'A step of the sequence still names this participant: change the scenario first.',
          },
        ])
      }
    }
    case 'link_code': {
      // Through the one writer of code links, in this transaction, under the project's lock: a
      // pattern the element holds already is accepted with nothing written.
      const element = rowOf(state, change.key)
      if (!element) return NOT_FOUND
      const result = await addElementCodeLink(
        project,
        element.id,
        change.codeKeyPattern,
        change.match,
        trx,
      )
      if (!result.ok) return linkCodeFailure(result)
      item.elementId = element.id
      return ACCEPTED
    }
  }
}

/**
 * Checks the operation again on the model as it is now, then writes it. Only this operation is
 * checked, not the rest of its batch (the plan said the whole batch): operations are accepted one
 * by one, so a check of the whole batch would refuse this one for a sibling the owner refused or
 * has not decided yet. What it needs of the batch is held by `depends_on` instead.
 */
async function applyItem(
  project: Project,
  proposal: ArchitectureProposal,
  item: ArchitectureProposalItem,
  siblings: readonly ArchitectureProposalItem[],
  trx: TransactionClientContract,
): Promise<Applied> {
  const isView = item.change.op === 'add_to_view' || item.change.op === 'remove_from_view'
  const locked = isView ? await lockView(project, item, siblings, trx) : null
  if (locked && 'status' in locked) return locked
  const view = locked as LockedView | null

  const state = await readModelState(project.id, trx)
  const resolved = resolveKeys(item, siblings, state)
  if (!resolved) return NOT_FOUND
  const changed = targetChanged(item, state)
  if (changed) return changed

  const check = checkChangeSet(state.model, [resolved], {
    origin: proposal.origin,
    ...(view ? { views: new Map([[view.diagram.id, view.content]]) } : {}),
  })
  // Already true of the model (or the view): accepted, nothing to write. A creation records the
  // element or the relation that holds it, as if it had made it.
  if (check.noOps.includes(0)) {
    if (resolved.op === 'create_element') item.elementId = rowOf(state, resolved.key)?.id ?? null
    if (resolved.op === 'create_relation') item.relationId = relationIdOf(state, resolved)
    return ACCEPTED
  }
  if (check.problems.length) return failed(ProposalItemFailure.Invalid, check.problems)
  return write(project, item, resolved, state, view, trx)
}

/** The operations whose target is an element, and those whose target is a relation. */
const ELEMENT_TARGET_OPS: readonly ModelChange['op'][] = [
  'update_element',
  'deprecate_element',
  'add_to_view',
  'remove_from_view',
  'link_code',
]
const RELATION_TARGET_OPS: readonly ModelChange['op'][] = ['update_relation', 'remove_relation']

/**
 * Once `created` (an accepted creation, written or already true of the model) holds its element
 * or relation, binds the pending operations of its proposal that target it and could not be
 * bound at the sending since it did not exist: they get what `targetOfChange` would have stored
 * had it existed then. An update or a deprecation of the element gets its id, its revision now
 * as `base` and its spec now as `before`; a view operation or a code link only its id (their
 * `base` is a view's version); an update or a removal of the relation its id and its spec now as
 * `before`. An edit by hand between this acceptance and theirs then makes them `stale`, as for
 * any target. `siblings` are the operations of the proposal, `created` among them as accepted;
 * `state` is the model read after the creation, under the project's lock.
 */
async function bindCreatedTarget(
  created: ArchitectureProposalItem,
  siblings: readonly ArchitectureProposalItem[],
  state: ProjectModelState,
  trx: TransactionClientContract,
): Promise<void> {
  const element =
    created.op === 'create_element' && created.elementId !== null
      ? state.elements.find((candidate) => candidate.id === created.elementId)
      : undefined
  const relation =
    created.op === 'create_relation' && created.relationId !== null
      ? relationSpecs(state).get(created.relationId)
      : undefined
  if (!element && !relation) return
  for (const sibling of siblings) {
    if (sibling.status !== ProposalItemStatus.Pending) continue
    const target = () => boundTarget(sibling, siblings, state)
    if (
      element &&
      sibling.elementId === null &&
      ELEMENT_TARGET_OPS.includes(sibling.op) &&
      target().elementId === element.id
    ) {
      sibling.useTransaction(trx)
      sibling.elementId = element.id
      if (sibling.op === 'update_element' || sibling.op === 'deprecate_element') {
        sibling.base = element.revision
        sibling.before = state.model.elements.find((spec) => spec.key === element.key) ?? null
      }
      await sibling.save()
    } else if (
      relation &&
      sibling.relationId === null &&
      RELATION_TARGET_OPS.includes(sibling.op) &&
      target().relationId === created.relationId
    ) {
      sibling.useTransaction(trx)
      sibling.relationId = created.relationId
      sibling.before = relation
      await sibling.save()
    }
  }
}

/** Locks the project row, then the item of the project and its proposal. */
async function lockItem(projectId: number, itemId: number, trx: TransactionClientContract) {
  await Project.query({ client: trx }).where('id', projectId).forUpdate().firstOrFail()
  const item = await ArchitectureProposalItem.query({ client: trx })
    .where('projectId', projectId)
    .where('id', itemId)
    .forUpdate()
    .first()
  if (!item) return null
  const proposal = await ArchitectureProposal.query({ client: trx })
    .where('id', item.architectureProposalId)
    .forUpdate()
    .firstOrFail()
  return { item, proposal }
}

const siblingsOf = (proposal: ArchitectureProposal, trx: TransactionClientContract) =>
  ArchitectureProposalItem.query({ client: trx })
    .where('architectureProposalId', proposal.id)
    .orderBy('position', 'asc')

/** Tells the project's webhooks a proposal settled, once its transaction committed. */
async function emitSettled(project: Project, proposal: ArchitectureProposal) {
  await emitWebhookEvent(WebhookEvent.ProposalSettled, project, {
    proposal: await webhookProposalRef(proposal),
  })
}

/**
 * Accepts one operation of a proposal of the owned project: it needs the operations it depends
 * on accepted (`depends_on`), turns `stale` when its target changed since the sending, and is
 * checked again on the model as it is (`checkChangeSet`) before it is written.
 */
export async function acceptItem(project: Project, itemId: number): Promise<AcceptOutcome> {
  const outcome = await db.transaction(async (trx): Promise<AcceptOutcome> => {
    const locked = await lockItem(project.id, itemId, trx)
    if (!locked) return { outcome: 'not_found' }
    const { item, proposal } = locked
    if (item.status !== ProposalItemStatus.Pending) return { outcome: 'not_pending', item }
    const siblings = await siblingsOf(proposal, trx)
    const waiting = siblings.filter(
      (sibling) =>
        item.dependsOn.includes(sibling.id) && sibling.status !== ProposalItemStatus.Accepted,
    )
    if (waiting.length) {
      return { outcome: 'depends_on', item, positions: waiting.map((s) => s.position) }
    }

    const applied = await applyItem(project, proposal, item, siblings, trx)
    item.useTransaction(trx)
    item.status = applied.status
    item.failure = applied.status === ProposalItemStatus.Failed ? applied.failure : null
    item.problems = applied.status === ProposalItemStatus.Failed ? applied.problems : null
    item.decidedAt = DateTime.now()
    await item.save()
    if (
      item.status === ProposalItemStatus.Accepted &&
      (item.op === 'create_element' || item.op === 'create_relation')
    ) {
      // `siblings` was read before the acceptance: `item` stands in it with what it made.
      const decided = siblings.map((sibling) => (sibling.id === item.id ? item : sibling))
      const state = await readModelState(project.id, trx)
      await bindCreatedTarget(item, decided, state, trx)
      await rekeyRefusals(item, decided, state, trx)
    }
    const settled = await settleIfDone(proposal, trx)
    return { outcome: applied.status, item, proposal, settled }
  })
  if ('settled' in outcome && outcome.settled) await emitSettled(project, outcome.proposal)
  return outcome
}

/** The pending operations of `siblings` that need `rejected`, directly or not. */
function dependants(
  rejected: ArchitectureProposalItem,
  siblings: readonly ArchitectureProposalItem[],
): ArchitectureProposalItem[] {
  const out = new Set<number>([rejected.id])
  let grew = true
  while (grew) {
    grew = false
    for (const sibling of siblings) {
      if (out.has(sibling.id) || sibling.status !== ProposalItemStatus.Pending) continue
      if (sibling.dependsOn.some((id) => out.has(id))) {
        out.add(sibling.id)
        grew = true
      }
    }
  }
  return siblings.filter((sibling) => sibling.id !== rejected.id && out.has(sibling.id))
}

/**
 * Refuses one operation and, with it, the pending operations that need it. The owner's refusal
 * keeps the same operation out of later batches of the project until "Propose again"
 * (`recordRefusal`; a text-only update only while its target stays as it is now); the
 * operations refused with it do not.
 */
export async function rejectItem(project: Project, itemId: number): Promise<RejectOutcome> {
  const outcome = await db.transaction(async (trx): Promise<RejectOutcome> => {
    const locked = await lockItem(project.id, itemId, trx)
    if (!locked) return { outcome: 'not_found' }
    const { item, proposal } = locked
    if (item.status !== ProposalItemStatus.Pending) return { outcome: 'not_pending', item }
    const now = DateTime.now()
    const siblings = await siblingsOf(proposal, trx).forUpdate()
    const cascaded = dependants(item, siblings)
    for (const [refused, blocksResend] of [
      [item, true] as const,
      ...cascaded.map((other) => [other, false] as const),
    ]) {
      refused.useTransaction(trx)
      refused.status = ProposalItemStatus.Rejected
      refused.blocksResend = blocksResend
      refused.decidedAt = now
      await refused.save()
    }
    await recordRefusal(item, siblings, await readModelState(project.id, trx), trx)
    const settled = await settleIfDone(proposal, trx)
    return {
      outcome: 'rejected',
      item,
      proposal,
      settled,
      cascaded: cascaded.map((other) => other.id),
    }
  })
  if ('settled' in outcome && outcome.settled) await emitSettled(project, outcome.proposal)
  return outcome
}

/**
 * "Refuse the rest": refuses every pending operation of the proposal, as the owner's refusals.
 * Answers null when the proposal is not the project's, `not_pending` when nothing waits.
 */
export async function rejectRest(
  project: Project,
  proposalId: number,
): Promise<ArchitectureProposal | 'not_pending' | null> {
  const outcome = await db.transaction(async (trx) => {
    await Project.query({ client: trx }).where('id', project.id).forUpdate().firstOrFail()
    const proposal = await ArchitectureProposal.query({ client: trx })
      .where('projectId', project.id)
      .where('id', proposalId)
      .forUpdate()
      .first()
    if (!proposal) return null
    if (proposal.status !== ProposalStatus.Pending) return 'not_pending' as const
    // Every operation, not only the pending ones: `recordRefusal` reads the accepted creations.
    const siblings = await siblingsOf(proposal, trx).forUpdate()
    const pending = siblings.filter((item) => item.status === ProposalItemStatus.Pending)
    const state = await readModelState(project.id, trx)
    const now = DateTime.now()
    for (const item of pending) {
      item.useTransaction(trx)
      item.status = ProposalItemStatus.Rejected
      item.blocksResend = true
      item.decidedAt = now
      await item.save()
      await recordRefusal(item, siblings, state, trx)
    }
    await settleIfDone(proposal, trx)
    return proposal
  })
  if (outcome instanceof ArchitectureProposal) await emitSettled(project, outcome)
  return outcome
}

/** The free texts the owner may edit, by operation; the others are the operation's structure. */
export type ItemTextEdit = {
  label?: string
  description?: string | null
  technology?: string | null
}

/**
 * The texts of a creation may be set or left out; an update's only where it sends them already,
 * since the names of the texts it sends are part of its fingerprint and of what it writes.
 */
const EDITABLE: Partial<Record<ModelChange['op'], readonly (keyof ItemTextEdit)[]>> = {
  create_element: ['label', 'description', 'technology'],
  update_element: ['label', 'description', 'technology'],
  // Never a relation's label: it is its identity.
  create_relation: ['technology'],
  update_relation: ['technology'],
}

/** The texts of this operation the owner may edit (and "Draft the texts" may write). */
export function editableFields(change: ModelChange): (keyof ItemTextEdit)[] {
  const fields = EDITABLE[change.op] ?? []
  if (change.op !== 'update_element' && change.op !== 'update_relation') return [...fields]
  return fields.filter((field) => (change as Partial<Record<string, unknown>>)[field] !== undefined)
}

export type EditOutcome =
  /** `kept`: with `onlyUnedited`, the fields left as the owner wrote them. */
  | { outcome: 'edited'; item: ArchitectureProposalItem; kept: (keyof ItemTextEdit)[] }
  | { outcome: 'not_found' }
  | { outcome: 'not_pending'; item: ArchitectureProposalItem }
  /** A field this operation has no free text for, or none to edit at all. */
  | { outcome: 'nothing_to_edit'; fields: string[] }
  | { outcome: 'invalid'; problems: ProposalItemProblem[] }
  /** With `onlyUnedited`: every field sent holds a text the owner wrote, none was written. */
  | { outcome: 'kept'; kept: (keyof ItemTextEdit)[] }

/**
 * Whether a free text of an operation is still the one its source sent (`sentTexts`), or empty:
 * one "Draft the texts" may write. A text the owner edited, or a text of an operation stored
 * before the sent texts were kept (`sentTexts` null) that is not empty, is the owner's.
 */
export function isUneditedText(
  item: Pick<ArchitectureProposalItem, 'change' | 'sentTexts'>,
  field: keyof ItemTextEdit,
): boolean {
  const current = (item.change as Partial<Record<keyof ItemTextEdit, unknown>>)[field]
  if (current === undefined || current === null || current === '') return true
  return item.sentTexts !== null && item.sentTexts[field] === current
}

/**
 * Edits the free texts of a pending operation (an element's label, description and technology; a
 * relation's technology; for an update, only those it sends): its structure, and so its
 * fingerprint, never moves. `null` or `''` clears a text; on a creation, it leaves the text out.
 * A text that looks like a secret is refused before the schema reads it. With `onlyUnedited` (the
 * drafts), a field whose text is no longer the one the source sent is left as it is, under the
 * same lock (`isUneditedText`), and named in `kept`.
 */
export async function editItem(
  project: Project,
  itemId: number,
  requested: ItemTextEdit,
  options: { onlyUnedited?: boolean } = {},
): Promise<EditOutcome> {
  return db.transaction(async (trx): Promise<EditOutcome> => {
    const locked = await lockItem(project.id, itemId, trx)
    if (!locked) return { outcome: 'not_found' }
    const { item } = locked
    if (item.status !== ProposalItemStatus.Pending) return { outcome: 'not_pending', item }
    const kept: (keyof ItemTextEdit)[] = []
    const edit: ItemTextEdit = { ...requested }
    if (options.onlyUnedited) {
      for (const field of Object.keys(edit) as (keyof ItemTextEdit)[]) {
        if (edit[field] === undefined || isUneditedText(item, field)) continue
        kept.push(field)
        delete edit[field]
      }
      if (kept.length && Object.values(edit).every((value) => value === undefined))
        return { outcome: 'kept', kept }
    }
    const allowed = editableFields(item.change)
    const sent = (Object.keys(edit) as (keyof ItemTextEdit)[]).filter(
      (field) => edit[field] !== undefined,
    )
    const refused = sent.filter((field) => !allowed.includes(field))
    if (!sent.length || refused.length) {
      return { outcome: 'nothing_to_edit', fields: allowed }
    }
    const secret = secretLikeInput(edit)
    if (secret) return { outcome: 'invalid', problems: [secret] }
    const next: Record<string, unknown> = { ...item.change }
    const creates = item.change.op === 'create_element' || item.change.op === 'create_relation'
    for (const field of sent) {
      const value = edit[field] === '' ? null : edit[field]
      if (value === null && creates) delete next[field]
      else next[field] = value
    }
    const parsed = modelChangeSchema.safeParse(next)
    if (!parsed.success) {
      return {
        outcome: 'invalid',
        problems: parsed.error.issues.slice(0, 10).map((issue) => ({
          code: 'invalid_input',
          message: `${issue.path.filter((part) => typeof part !== 'symbol').join('.')}: ${issue.message}`,
        })),
      }
    }
    // The structure never moves: the fingerprint is the one stored.
    const idByKey = new Map(Object.entries(item.keyRefs))
    if (fingerprintHash(parsed.data, idByKey) !== item.fingerprintHash) {
      return { outcome: 'nothing_to_edit', fields: allowed }
    }
    item.useTransaction(trx)
    item.change = parsed.data
    // The owner's text is the owner's: what the source sent for that field is no longer kept
    // (`isUneditedText` then reads it as the owner's, unless the owner cleared it). A drafted
    // text is recorded as sent: it is the source's, not the owner's, and may be drafted again.
    const remaining = { ...(item.sentTexts ?? {}) }
    for (const field of sent) {
      if (!options.onlyUnedited) delete remaining[field]
      else {
        const value = (parsed.data as Partial<Record<keyof ItemTextEdit, unknown>>)[field]
        if (typeof value === 'string') remaining[field] = value
        else delete remaining[field]
      }
    }
    if (item.sentTexts !== null || options.onlyUnedited) item.sentTexts = remaining
    await item.save()
    return { outcome: 'edited', item, kept }
  })
}

export type ProposeAgainOutcome =
  | { outcome: 'lifted'; item: ArchitectureProposalItem }
  | { outcome: 'not_found' }
  | { outcome: 'not_rejected'; item: ArchitectureProposalItem }

/**
 * "Propose again" on a refused operation: lifts the owner's refusal of the same operation (same
 * fingerprint) in the project, so a source may send it again. The operation itself stays refused
 * in the history.
 */
export async function proposeAgain(project: Project, itemId: number): Promise<ProposeAgainOutcome> {
  return db.transaction(async (trx): Promise<ProposeAgainOutcome> => {
    const locked = await lockItem(project.id, itemId, trx)
    if (!locked) return { outcome: 'not_found' }
    const { item } = locked
    if (item.status !== ProposalItemStatus.Rejected) return { outcome: 'not_rejected', item }
    await liftRefusal(project.id, item.fingerprintHash, trx)
    await ArchitectureProposalItem.query({ client: trx })
      .where('projectId', project.id)
      .where('fingerprintHash', item.fingerprintHash)
      .where('status', ProposalItemStatus.Rejected)
      .where('blocksResend', true)
      .update({ blocksResend: false })
    item.blocksResend = false
    return { outcome: 'lifted', item }
  })
}
