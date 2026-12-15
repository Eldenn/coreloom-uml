import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  checkChangeSet,
  type ModelChange,
  type ModelChangeOp,
  type ModelChangeProblem,
  modelChangeBatchSchema,
  secretLikeProblem,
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
} from '#app/architecture-proposals/models/architecture-proposal-item'
import {
  fingerprintHash,
  keysOf,
  linkedProjectViews,
  pruneEndedProposals,
  readModelState,
  webhookProposalRef,
} from '#app/architecture-proposals/services/proposal-state'
import Diagram from '#app/diagrams/models/diagram'
import Project from '#app/projects/models/project'
import { WebhookEvent } from '#app/webhooks/constants/webhooks'
import { emitWebhookEvent } from '#app/webhooks/services/webhook-events'

/*
 * The only way a proposal is stored. A coding agent (the MCP tool, `origin: agent`) and the drift
 * of a code map (`origin: code`) both call `createProposal`, which parses the batch with
 * `packages/uml`'s schema, refuses one holding a value that looks like a secret, checks the whole
 * batch with `checkChangeSet` on the model as it is (and the project's linked views, as stored),
 * then drops what would change nothing, what already waits in the project and what the owner
 * refused (until "Propose again"), with what needs a dropped operation; all of it under a lock on
 * the project row. Nothing here writes the model: proposals live in their own tables.
 */

/** Who sent the batch, as stored with it; never a token's value. */
export type ProposalSource =
  | {
      origin: typeof ProposalOrigin.Agent
      /** The access token the agent used, and its name, kept after the token is revoked. */
      apiTokenId: number | null
      agentLabel: string
      branch?: string | null
      commitSha?: string | null
    }
  | {
      origin: typeof ProposalOrigin.Code
      codeMapId: number
      /** The map the drift was computed from (O3). */
      baseCodeMapId: number | null
      branch: string | null
      commitSha: string | null
    }

/** A problem of a refused batch: the batch's or the model's, with the position it is about. */
export type ProposalProblem =
  | ModelChangeProblem
  | { code: string; message: string; index?: number; path?: (string | number)[] }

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
  /** The batch does not parse, holds a secret-looking value, or `checkChangeSet` refuses it. */
  | { ok: false; reason: 'invalid'; problems: ProposalProblem[] }
  /** Every operation was dropped: nothing to propose. */
  | { ok: false; reason: 'empty'; dropped: DroppedChange[] }
  /** The project already has `PROPOSAL_LIMITS.agentPending` agent proposals waiting. */
  | { ok: false; reason: 'full' }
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
  trx: TransactionClientContract,
): Promise<ProposalProblem[]> {
  const asked = changes.flatMap((change, index) =>
    (change.op === 'add_to_view' || change.op === 'remove_from_view') && !linked.has(change.viewId)
      ? [{ index, change }]
      : [],
  )
  if (!asked.length) return []
  // A view of an unlinked architecture of this project: say why. Any other id stays
  // `checkChangeSet`'s `view_missing`.
  const ids = [...new Set(asked.map(({ change }) => ('viewId' in change ? change.viewId : 0)))]
  const unlinked = await Diagram.query({ client: trx })
    .whereIn('id', ids)
    .whereIn('architectureId', (architectures) =>
      architectures
        .from('architectures')
        .where('project_id', projectId)
        .whereNull('model_linked_at')
        .select('id'),
    )
    .select('id')
  const unlinkedIds = new Set(unlinked.map((diagram) => diagram.id))
  return asked.flatMap(({ index, change }) =>
    'viewId' in change && unlinkedIds.has(change.viewId)
      ? [
          {
            code: 'view_not_linked',
            index,
            message: `changes[${index}] (${change.op}): ${NOT_LINKED_MESSAGE}`,
          },
        ]
      : [],
  )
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
  state: Awaited<ReturnType<typeof readModelState>>,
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
      const index = state.model.relations.findIndex(
        (relation) =>
          relation.fromKey === change.fromKey &&
          relation.toKey === change.toKey &&
          relation.label === change.label,
      )
      const row = index === -1 ? undefined : state.relations[index]
      return {
        ...none,
        relationId: row?.id ?? null,
        before: index === -1 ? null : (state.model.relations[index] ?? null),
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
  refused: ReadonlySet<string>,
) {
  const dropped = new Map<number, DroppedChange>()
  for (const i of order) {
    const op = (changes[i] as ModelChange).op
    const hash = hashes[i] as string
    if (noOps.has(i)) dropped.set(i, { position: i, op, reason: DroppedReason.NoOp })
    else if (pending.has(hash))
      dropped.set(i, { position: i, op, reason: DroppedReason.AlreadyPending })
    else if (refused.has(hash)) dropped.set(i, { position: i, op, reason: DroppedReason.Refused })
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
 * Marks the code proposal pending for the same project and branch `superseded` and its pending
 * operations `stale` (O3: the next drift is computed from its base map); answers it.
 */
async function supersedeCodeProposal(
  projectId: number,
  branch: string | null,
  trx: TransactionClientContract,
): Promise<ArchitectureProposal | null> {
  const query = ArchitectureProposal.query({ client: trx })
    .where('projectId', projectId)
    .where('origin', ProposalOrigin.Code)
    .where('status', ProposalStatus.Pending)
  if (branch === null) query.whereNull('branch')
  else query.where('branch', branch)
  const old = await query.forUpdate().first()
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

/** The fingerprints pending, and refused by the owner without "Propose again", in the project. */
async function projectFingerprints(projectId: number, trx: TransactionClientContract) {
  const rows = await ArchitectureProposalItem.query({ client: trx })
    .where('projectId', projectId)
    .where((query) =>
      query
        .where('status', ProposalItemStatus.Pending)
        .orWhere((refused) =>
          refused.where('status', ProposalItemStatus.Rejected).where('blocksResend', true),
        ),
    )
    .select('fingerprintHash', 'status')
  const pending = new Set<string>()
  const refused = new Set<string>()
  for (const row of rows) {
    if (row.status === ProposalItemStatus.Pending) pending.add(row.fingerprintHash)
    else refused.add(row.fingerprintHash)
  }
  return { pending, refused }
}

/** The zod issues of a batch that does not parse, as problems with the position they are about. */
function parseProblems(issues: readonly { path: PropertyKey[]; message: string }[]) {
  return issues.map((issue): ProposalProblem => {
    const path = issue.path.filter(
      (part): part is string | number => typeof part === 'string' || typeof part === 'number',
    )
    const index = path[0] === 'changes' && typeof path[1] === 'number' ? path[1] : undefined
    return {
      code: 'invalid_input',
      message: `${path.join('.') || 'batch'}: ${issue.message}`,
      path,
      ...(index === undefined ? {} : { index }),
    }
  })
}

/**
 * Stores a batch of changes proposed to the project's model, for the owner to review one by one.
 * `batch` is what the source sent (`{ summary, changes }`), parsed here. Answers the proposal
 * with what was kept and what was dropped, or why nothing was stored. Once stored, the project's
 * webhooks are told (`proposal.created`, and `proposal.settled` for a code proposal it
 * superseded). The caller checked that the project is the account's and the flags are on.
 */
export async function createProposal(
  project: Project,
  batch: unknown,
  source: ProposalSource,
): Promise<CreateProposalResult> {
  const parsed = modelChangeBatchSchema(source.origin).safeParse(batch)
  if (!parsed.success)
    return { ok: false, reason: 'invalid', problems: parseProblems(parsed.error.issues) }
  const { summary } = parsed.data
  const changes: ModelChange[] = parsed.data.changes
  const secret = secretLikeProblem(changes, summary)
  if (secret) return { ok: false, reason: 'invalid', problems: [secret] }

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

      const state = await readModelState(project.id, trx)
      const views = await linkedProjectViews(project.id, trx)
      const unlinked = await unlinkedViewProblems(project.id, changes, views, trx)
      const contents = new Map<number, UmlSpec>([...views].map(([id, view]) => [id, view.content]))
      const check = checkChangeSet(state.model, changes, {
        origin: source.origin,
        views: contents,
      })
      const notLinked = new Set(unlinked.map((problem) => problem.index))
      const problems: ProposalProblem[] = [
        ...unlinked,
        ...check.problems.filter(
          (problem) => !(problem.code === 'view_missing' && notLinked.has(problem.index)),
        ),
      ]
      const noOps = new Set(check.noOps)
      const allNoOps = noOps.size === changes.length
      if (problems.length && !(allNoOps && problems.every((p) => p.code === 'empty_batch')))
        throw new ProposalRefused({ ok: false, reason: 'invalid', problems })

      // A new code proposal replaces the one pending for its branch first, so what it proposes
      // again is not dropped as already pending.
      const superseded =
        source.origin === ProposalOrigin.Code
          ? await supersedeCodeProposal(project.id, source.branch, trx)
          : null
      const idByKey = new Map(state.elements.map((element) => [element.key, element.id]))
      const hashes = changes.map((change) => fingerprintHash(change, idByKey))
      const { pending, refused } = await projectFingerprints(project.id, trx)
      const sorted = sortOut(changes, check.order, check.dependsOn, noOps, hashes, pending, refused)
      if (!sorted.kept.length)
        throw new ProposalRefused({ ok: false, reason: 'empty', dropped: sorted.dropped })

      const proposal = await ArchitectureProposal.create(
        {
          projectId: project.id,
          userId: locked.userId,
          origin: source.origin,
          status: ProposalStatus.Pending,
          summary,
          apiTokenId: source.origin === ProposalOrigin.Agent ? source.apiTokenId : null,
          agentLabel:
            source.origin === ProposalOrigin.Agent
              ? source.agentLabel.slice(0, PROPOSAL_LIMITS.agentLabel)
              : null,
          codeMapId: source.origin === ProposalOrigin.Code ? source.codeMapId : null,
          baseCodeMapId: source.origin === ProposalOrigin.Code ? source.baseCodeMapId : null,
          branch: source.branch?.slice(0, PROPOSAL_LIMITS.branch) ?? null,
          commitSha: source.commitSha?.slice(0, PROPOSAL_LIMITS.commitSha) ?? null,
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
            fingerprintHash: hashes[position] as string,
            keyRefs,
            ...targetOfChange(change, state, views),
            dependsOn: [],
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
      if (superseded) await pruneEndedProposals(project.id, trx)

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
