import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  type ChangeSetCheck,
  checkProposal,
  type ModelChange,
  type ModelChangeBatch,
  type ModelChangeOp,
  type ModelChangeProblem,
  type UmlSpec,
} from '@coreloom-uml/uml'
import { DateTime } from 'luxon'
import {
  DroppedReason,
  PROPOSAL_LIMITS,
  ProposalItemStatus,
  ProposalOrigin,
  ProposalStatus,
} from '#app/architecture-proposals/constants/proposal'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import ArchitectureProposalItem, {
  type ProposalItemBefore,
  type ProposalItemTexts,
} from '#app/architecture-proposals/models/architecture-proposal-item'
import { proposalsEnabled } from '#app/architecture-proposals/services/owned-proposal'
import { type CodeLane, whereCodeLane } from '#app/architecture-proposals/services/proposal-lanes'
import {
  bindRefusals,
  blockingRefusals,
  isTextOnlyUpdate,
} from '#app/architecture-proposals/services/proposal-refusals'
import {
  cutCodePoints,
  type SourceProblem,
  sourceProblems,
} from '#app/architecture-proposals/services/proposal-source'
import {
  currentFingerprintHash,
  fingerprintHash,
  fingerprintVariants,
  keysOf,
  type LinkedProjectView,
  linkedProjectViews,
  type ProjectModelState,
  pruneEndedProposals,
  readModelState,
  relationIdOf,
  relationSpecs,
  webhookProposalRef,
} from '#app/architecture-proposals/services/proposal-state'
import Diagram from '#app/diagrams/models/diagram'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'
import { WebhookEvent } from '#app/webhooks/constants/webhooks'
import { emitWebhookEvent } from '#app/webhooks/services/webhook-events'

/*
 * The only way a proposal is stored. A coding agent (the MCP tool, `origin: agent`) and the drift
 * of a code map (`origin: code`) both call `createProposal` with the batch as the source sent it.
 * It refuses a source whose branch or commit is not one, then judges the batch with
 * `checkProposal` of `packages/uml` alone (a value or a field name that looks like a secret
 * first, then the schema of the origin, then `checkChangeSet` on the model and the project's
 * linked views as stored), once without a lock, so a batch that cannot be stored never waits on
 * the project's lock, then again under it; then drops what would change nothing, what already
 * waits in the project and what the owner refused (until "Propose again"), with what needs a
 * dropped operation. Nothing here writes the model: proposals live in their own tables.
 */

/** Who sent the batch, as stored with it; never a token's value. */
export type ProposalSource =
  | {
      origin: typeof ProposalOrigin.Agent
      /** The access token the agent used, and its name, kept after the token is revoked. */
      apiTokenId: number | null
      agentLabel: string
      /** The Git branch and commit the agent says it worked on: checked, refused when not one. */
      branch?: string | null
      commitSha?: string | null
    }
  | {
      origin: typeof ProposalOrigin.Code
      codeMapId: number
      /** The map the drift was computed from (O3). */
      baseCodeMapId: number | null
      branch: string | null
      /** The map's repository: with `branch`, the lane of the drift (`CodeLane`). */
      repositoryUrl: string | null
      commitSha: string | null
      /** Operations of the drift left out past the batch's size. */
      truncated?: number
    }

/** A problem of a refused batch: the batch's, the model's or the source's, never a value. */
export type ProposalProblem = ModelChangeProblem | SourceProblem | ViewNotLinkedProblem

type ViewNotLinkedProblem = { code: 'view_not_linked'; index: number; message: string }

/** An operation that was stored, by its position in the batch as sent. */
export type KeptChange = { position: number; itemId: number; op: ModelChangeOp }

/** An operation that was not stored, though the batch was, and why. */
export type DroppedChange = {
  position: number
  op: ModelChangeOp
  reason: DroppedReason
  /** For `depends_on_dropped`: the positions of the dropped operations it needs. */
  needs?: number[]
}

export type CreateProposalResult =
  | {
      ok: true
      proposal: ArchitectureProposal
      kept: KeptChange[]
      dropped: DroppedChange[]
    }
  /** The source or the batch cannot be stored: why, by position, never repeating a value. */
  | { ok: false; reason: 'invalid'; problems: ProposalProblem[] }
  /** Every operation was dropped: nothing to propose. */
  | { ok: false; reason: 'empty'; dropped: DroppedChange[] }
  /** The project already has `PROPOSAL_LIMITS.agentPending` agent proposals waiting. */
  | { ok: false; reason: 'full' }
  /**
   * A code proposal whose lane already holds one of the same or a newer map (checked under the
   * project's lock: two drifts run at once never let the older map supersede the newer).
   */
  | { ok: false; reason: 'outdated' }
  /** No such project, or `architecture-agents` or `architecture-model` is off for its owner. */
  | { ok: false; reason: 'not_found' }

/** Refused inside the transaction, so nothing written before survives. */
class ProposalRefused extends Error {
  constructor(readonly result: Extract<CreateProposalResult, { ok: false }>) {
    super('Proposal refused')
  }
}

export const NOT_LINKED_MESSAGE =
  'This architecture is not linked to the model yet: the owner links it from the Model tab.'

/**
 * A view operation that names a view of an architecture of this project not linked to the model:
 * refused with what the agent should tell the owner.
 */
async function unlinkedViewProblems(
  projectId: number,
  changes: readonly ModelChange[],
  linked: ReadonlyMap<number, unknown>,
  client?: TransactionClientContract,
): Promise<ViewNotLinkedProblem[]> {
  const asked = changes.flatMap((change, index) =>
    (change.op === 'add_to_view' || change.op === 'remove_from_view') && !linked.has(change.viewId)
      ? [{ index, op: change.op, viewId: change.viewId }]
      : [],
  )
  if (!asked.length) return []
  // A view of an unlinked architecture of this project: say why. Any other id stays
  // `checkChangeSet`'s `view_missing`.
  const unlinked = await Diagram.query({ client })
    .whereIn('id', [...new Set(asked.map(({ viewId }) => viewId))])
    .whereIn('architectureId', (architectures) =>
      architectures
        .from('architectures')
        .where('project_id', projectId)
        .whereNull('model_linked_at')
        .select('id'),
    )
    .select('id')
  const unlinkedIds = new Set(unlinked.map((diagram) => diagram.id))
  return asked.flatMap(({ index, op, viewId }) =>
    unlinkedIds.has(viewId)
      ? [
          {
            code: 'view_not_linked' as const,
            index,
            message: `changes[${index}] (${op}): ${NOT_LINKED_MESSAGE}`,
          },
        ]
      : [],
  )
}

/** A batch `checkProposal` read and checked, with every problem to refuse it for. */
type Judged =
  | { ok: true; batch: ModelChangeBatch; check: ChangeSetCheck }
  | { ok: false; problems: ProposalProblem[] }

/**
 * `checkProposal` on the model and the linked views as read: a view operation on a view of an
 * unlinked architecture of the project says so, instead of `view_missing`. A batch whose every
 * operation changes nothing is not refused here: it is answered `empty`, each `no_op`.
 */
async function judge(
  projectId: number,
  input: unknown,
  origin: ProposalSource['origin'],
  state: ProjectModelState,
  views: ReadonlyMap<number, LinkedProjectView>,
  client?: TransactionClientContract,
): Promise<Judged> {
  const contents = new Map<number, UmlSpec>([...views].map(([id, view]) => [id, view.content]))
  const judged = checkProposal(state.model, input, { origin, views: contents })
  if (!judged.batch || !judged.check) return { ok: false, problems: judged.problems }
  const { batch, check } = judged
  const unlinked = await unlinkedViewProblems(projectId, batch.changes, views, client)
  const notLinked = new Set(unlinked.map((problem) => problem.index))
  const allNoOps = check.noOps.length === batch.changes.length
  const problems: ProposalProblem[] = [
    ...unlinked,
    ...check.problems.filter(
      (problem) =>
        !(problem.code === 'view_missing' && notLinked.has(problem.index ?? -1)) &&
        !(problem.code === 'empty_batch' && allNoOps),
    ),
  ]
  return problems.length ? { ok: false, problems } : { ok: true, batch, check }
}

/** The target an operation reads its staleness from, as stored with it. */
type Target = {
  elementId: number | null
  relationId: number | null
  diagramId: number | null
  base: number | null
  before: ProposalItemBefore | null
}

function targetOfChange(
  change: ModelChange,
  state: ProjectModelState,
  views: ReadonlyMap<number, { diagram: Diagram }>,
): Target {
  const none: Target = {
    elementId: null,
    relationId: null,
    diagramId: null,
    base: null,
    before: null,
  }
  const elementOf = (key: string) => state.elements.find((element) => element.key === key)
  const specOf = (key: string) => state.model.elements.find((element) => element.key === key)
  switch (change.op) {
    case 'create_element':
    case 'create_relation':
      return none
    case 'update_element':
    case 'deprecate_element': {
      const element = elementOf(change.key)
      return {
        ...none,
        elementId: element?.id ?? null,
        base: element?.revision ?? null,
        before: specOf(change.key) ?? null,
      }
    }
    case 'link_code':
      return { ...none, elementId: elementOf(change.key)?.id ?? null }
    case 'update_relation':
    case 'remove_relation': {
      const id = relationIdOf(state, change)
      return {
        ...none,
        relationId: id,
        before: id === null ? null : (relationSpecs(state).get(id) ?? null),
      }
    }
    case 'add_to_view':
    case 'remove_from_view': {
      const view = views.get(change.viewId)
      return {
        ...none,
        elementId: elementOf(change.key)?.id ?? null,
        diagramId: view?.diagram.id ?? null,
        base: view?.diagram.version ?? null,
      }
    }
  }
}

/**
 * Which operations of a checked batch are stored, in the order they apply: a no-op is dropped
 * and what needs it still stands (the model already holds what it needed); an operation pending
 * or refused in the project is dropped, and so is what needs one dropped that way.
 */
function sortOut(
  changes: readonly ModelChange[],
  order: readonly number[],
  dependsOn: readonly number[][],
  noOps: ReadonlySet<number>,
  hashes: readonly string[],
  pending: ReadonlySet<string>,
  /** The positions of the operations the owner refused. */
  refused: ReadonlySet<number>,
) {
  const dropped = new Map<number, DroppedChange>()
  for (const i of order) {
    const op = (changes[i] as ModelChange).op
    const hash = hashes[i] as string
    if (noOps.has(i)) dropped.set(i, { position: i, op, reason: DroppedReason.NoOp })
    else if (pending.has(hash))
      dropped.set(i, { position: i, op, reason: DroppedReason.AlreadyPending })
    else if (refused.has(i)) dropped.set(i, { position: i, op, reason: DroppedReason.Refused })
    else {
      const needs = (dependsOn[i] ?? []).filter(
        (j) => dropped.has(j) && dropped.get(j)?.reason !== DroppedReason.NoOp,
      )
      if (needs.length)
        dropped.set(i, { position: i, op, reason: DroppedReason.DependsOnDropped, needs })
    }
  }
  return {
    kept: order.filter((i) => !dropped.has(i)),
    dropped: [...dropped.values()].sort((a, b) => a.position - b.position),
  }
}

/**
 * The free texts of a change as its source sent them (`ArchitectureProposalItem.sentTexts`), the
 * ones the owner may edit: an element's label, description and technology, a relation's
 * technology.
 */
function sentTexts(change: ModelChange): ProposalItemTexts {
  const texts: ProposalItemTexts = {}
  const fields = change as Partial<Record<keyof ProposalItemTexts, unknown>>
  for (const field of ['label', 'description', 'technology'] as const) {
    const value = fields[field]
    if (typeof value === 'string') texts[field] = value
  }
  return texts
}

/**
 * Marks the code proposal pending for the same project and lane (repository and branch)
 * `superseded` and its pending operations `stale` (O3: the next drift is computed from its base
 * map); answers it.
 */
async function supersedeCodeProposal(
  projectId: number,
  lane: CodeLane,
  trx: TransactionClientContract,
): Promise<ArchitectureProposal | null> {
  const query = ArchitectureProposal.query({ client: trx })
    .where('projectId', projectId)
    .where('status', ProposalStatus.Pending)
  const old = await whereCodeLane(query, lane).forUpdate().first()
  if (!old) return null
  const now = DateTime.now()
  await ArchitectureProposalItem.query({ client: trx })
    .where('architectureProposalId', old.id)
    .where('status', ProposalItemStatus.Pending)
    .update({ status: ProposalItemStatus.Stale, decidedAt: now.toJSDate() })
  old.useTransaction(trx)
  old.status = ProposalStatus.Superseded
  old.settledAt = now
  await old.save()
  return old
}

/**
 * The fingerprints of the operations pending in the project, as the model names their elements
 * now (`currentFingerprintHash`): one stored before an element it names existed still matches the
 * same operation sent once that element is made, under whatever key it has.
 */
async function pendingFingerprints(
  projectId: number,
  state: ProjectModelState,
  trx: TransactionClientContract,
) {
  const pending = await ArchitectureProposalItem.query({ client: trx })
    .where('projectId', projectId)
    .where('status', ProposalItemStatus.Pending)
  if (!pending.length) return new Set<string>()
  const created = await ArchitectureProposalItem.query({ client: trx })
    .whereIn('architectureProposalId', [
      ...new Set(pending.map((item) => item.architectureProposalId)),
    ])
    .where('op', 'create_element')
    .where('status', ProposalItemStatus.Accepted)
  const createdBy = new Map<number, ArchitectureProposalItem[]>()
  for (const item of created) {
    const items = createdBy.get(item.architectureProposalId) ?? []
    items.push(item)
    createdBy.set(item.architectureProposalId, items)
  }
  return new Set(
    pending.map((item) =>
      currentFingerprintHash(item, createdBy.get(item.architectureProposalId) ?? [], state),
    ),
  )
}

/**
 * The lazy bind of the refusals a batch's text-only updates match (`bindRefusals`), in a short
 * transaction of its own that commits before the batch is judged under the lock: a batch dropped
 * whole (`empty`, the common case of an agent sending again only what was refused) rolls its own
 * transaction back, and the bind must survive it. Same lock order as every write of the model:
 * the project row first, then the model read again under it. A failure is logged and never fails
 * the sending: the refusals it would have bound keep no condition and block, which is the safe
 * side, and the next sending binds them.
 */
async function bindRefusalsApart(projectId: number, changes: readonly ModelChange[]) {
  try {
    await db.transaction(async (trx) => {
      const locked = await Project.query({ client: trx }).where('id', projectId).forUpdate().first()
      if (!locked) return
      await bindRefusals(projectId, changes, await readModelState(projectId, trx), trx)
    })
  } catch (error) {
    logger.warn(
      { projectId, code: (error as { code?: unknown }).code ?? null },
      'architecture proposal refusals could not be bound',
    )
  }
}

/**
 * Stores a batch of changes proposed to the project's model, for the owner to review one by one.
 * `input` is the batch as the source sent it (`{ summary, changes }`, any JSON), judged here by
 * `checkProposal` alone. Answers the proposal with what was kept and what was dropped, or why
 * nothing was stored (`not_found` while `architecture-agents` or `architecture-model` is off for
 * the project's owner: this door fails closed whoever calls it). Once stored, the project's
 * webhooks are told (`proposal.created`, and `proposal.settled` for a code proposal it
 * superseded). The caller checked that the project is the account's.
 */
export async function createProposal(
  project: Project,
  input: unknown,
  source: ProposalSource,
): Promise<CreateProposalResult> {
  const owner = await User.find(project.userId)
  if (!owner || !(await proposalsEnabled(owner))) return { ok: false, reason: 'not_found' }
  const badSource = sourceProblems(source)
  if (badSource.length) return { ok: false, reason: 'invalid', problems: badSource }

  // Judged once without the lock: a batch that cannot be stored never waits on it.
  const first = await judge(
    project.id,
    input,
    source.origin,
    await readModelState(project.id),
    await linkedProjectViews(project.id),
  )
  if (!first.ok) return { ok: false, reason: 'invalid', problems: first.problems }
  if (first.batch.changes.some(isTextOnlyUpdate))
    await bindRefusalsApart(project.id, first.batch.changes)

  let stored: {
    superseded: ArchitectureProposal | null
    answer: Extract<CreateProposalResult, { ok: true }>
  }
  try {
    stored = await db.transaction(async (trx) => {
      const locked = await Project.query({ client: trx })
        .where('id', project.id)
        .forUpdate()
        .first()
      if (!locked) throw new ProposalRefused({ ok: false, reason: 'not_found' })

      if (source.origin === ProposalOrigin.Agent) {
        const [row] = await ArchitectureProposal.query({ client: trx })
          .where('projectId', project.id)
          .where('origin', ProposalOrigin.Agent)
          .where('status', ProposalStatus.Pending)
          .count('* as total')
        if (Number(row.$extras.total) >= PROPOSAL_LIMITS.agentPending)
          throw new ProposalRefused({ ok: false, reason: 'full' })
      }

      // A drift that passed its own check before a newer map of its lane was proposed (two
      // workers at once) is refused here, under the lock: the older never supersedes the newer.
      if (source.origin === ProposalOrigin.Code) {
        const query = ArchitectureProposal.query({ client: trx })
          .where('projectId', project.id)
          .where('codeMapId', '>=', source.codeMapId)
        if (await whereCodeLane(query, source).first())
          throw new ProposalRefused({ ok: false, reason: 'outdated' })
      }

      // Judged again on the model as the lock holds it.
      const state = await readModelState(project.id, trx)
      const views = await linkedProjectViews(project.id, trx)
      const judged = await judge(project.id, input, source.origin, state, views, trx)
      if (!judged.ok)
        throw new ProposalRefused({ ok: false, reason: 'invalid', problems: judged.problems })
      const { batch, check } = judged
      const changes = batch.changes

      // A new code proposal replaces the one pending for its lane first, so what it proposes
      // again is not dropped as already pending.
      const superseded =
        source.origin === ProposalOrigin.Code
          ? await supersedeCodeProposal(project.id, source, trx)
          : null
      const idByKey = new Map(state.elements.map((element) => [element.key, element.id]))
      const hashes = changes.map((change) => fingerprintHash(change, idByKey))
      const pending = await pendingFingerprints(project.id, state, trx)
      const refused = await blockingRefusals(project.id, state, trx)
      // A refusal recorded before an element it names existed names that element by its key.
      const refusedAt = new Set(
        changes.flatMap((change, i) =>
          fingerprintVariants(change, idByKey).some((hash) => refused.has(hash)) ? [i] : [],
        ),
      )
      const sorted = sortOut(
        changes,
        check.order,
        check.dependsOn,
        new Set(check.noOps),
        hashes,
        pending,
        refusedAt,
      )
      if (!sorted.kept.length)
        throw new ProposalRefused({ ok: false, reason: 'empty', dropped: sorted.dropped })

      const proposal = await ArchitectureProposal.create(
        {
          projectId: project.id,
          userId: locked.userId,
          origin: source.origin,
          status: ProposalStatus.Pending,
          summary: batch.summary,
          apiTokenId: source.origin === ProposalOrigin.Agent ? source.apiTokenId : null,
          agentLabel:
            source.origin === ProposalOrigin.Agent
              ? cutCodePoints(source.agentLabel, PROPOSAL_LIMITS.agentLabel)
              : null,
          codeMapId: source.origin === ProposalOrigin.Code ? source.codeMapId : null,
          baseCodeMapId: source.origin === ProposalOrigin.Code ? source.baseCodeMapId : null,
          branch: source.branch ?? null,
          repositoryUrl: source.origin === ProposalOrigin.Code ? source.repositoryUrl : null,
          truncated: source.origin === ProposalOrigin.Code ? (source.truncated ?? 0) : 0,
          commitSha: source.commitSha ?? null,
          modelRevision: state.modelRevision,
          settledAt: null,
        },
        { client: trx },
      )

      const itemByPosition = new Map<number, ArchitectureProposalItem>()
      // Stored in the order sent; each with the elements of the model it names, by id.
      for (const position of [...sorted.kept].sort((a, b) => a - b)) {
        const change = changes[position] as ModelChange
        const keyRefs: Record<string, number> = {}
        for (const key of keysOf(change)) {
          const id = idByKey.get(key)
          if (id !== undefined) keyRefs[key] = id
        }
        const item = await ArchitectureProposalItem.create(
          {
            architectureProposalId: proposal.id,
            projectId: project.id,
            position,
            op: change.op,
            change,
            sentTexts: sentTexts(change),
            fingerprintHash: hashes[position] as string,
            keyRefs,
            ...targetOfChange(change, state, views),
            dependsOn: [],
            writtenViews: [],
            status: ProposalItemStatus.Pending,
            failure: null,
            problems: null,
            blocksResend: false,
            decidedAt: null,
          },
          { client: trx },
        )
        itemByPosition.set(position, item)
      }
      for (const [position, item] of itemByPosition) {
        const needs = (check.dependsOn[position] ?? []).flatMap((j) => {
          const id = itemByPosition.get(j)?.id
          return id === undefined ? [] : [id]
        })
        if (!needs.length) continue
        item.useTransaction(trx)
        item.dependsOn = needs
        await item.save()
      }
      if (superseded) await pruneEndedProposals(project.id, trx, superseded.id)

      return {
        superseded,
        answer: {
          ok: true as const,
          proposal,
          kept: [...itemByPosition].map(([position, item]) => ({
            position,
            itemId: item.id,
            op: item.op,
          })),
          dropped: sorted.dropped,
        },
      }
    })
  } catch (error) {
    if (error instanceof ProposalRefused) return error.result
    throw error
  }

  // Told once the proposal is committed; never fails the sending.
  if (stored.superseded) {
    await emitWebhookEvent(WebhookEvent.ProposalSettled, project, {
      proposal: await webhookProposalRef(stored.superseded),
    })
  }
  await emitWebhookEvent(WebhookEvent.ProposalCreated, project, {
    proposal: await webhookProposalRef(stored.answer.proposal),
  })
  return stored.answer
}
