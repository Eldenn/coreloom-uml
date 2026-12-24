import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { findOwnedProject } from '#app/projects/services/owned-project'
import {
  REQUIREMENT_LINK_LIMITS,
  RequirementLinkOrigin,
  RequirementLinkState,
} from '#app/requirement-verdicts/constants/requirement-code-links'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import { type LinkNode, readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import {
  lockProjectVerdicts,
  markVerdictStale,
} from '#app/requirement-verdicts/services/requirement-verdicts'
import type {
  RequirementCodeLinkOutput,
  RequirementCodeLinksOutput,
} from '#app/requirement-verdicts/validators/requirement-code-links-output'
import Requirement from '#app/requirements/models/requirement'
import type User from '#app/users/models/user'

/*
 * The links of a project's requirements to its code: the only writer of `requirement_code_links`.
 * A link names a node by code key; a model's proposal never changes a link the owner confirmed or
 * dismissed, and a requirement holds at most `REQUIREMENT_LINK_LIMITS.perRequirement` links that
 * are not dismissed. Writes for one requirement run under a lock on its row; those that change its
 * confirmed links make its verdict stale in the same transaction, under the project's verdict lock,
 * taken first (`lockConfirmedLinks`).
 */

export const REQUIREMENT_LINK_NOT_FOUND = {
  error: { message: 'Requirement link not found' },
} as const

/** The one way a link leaves the API, with the node it names when the newest map holds it. */
export function serializeRequirementLink(
  link: RequirementCodeLink,
  node?: LinkNode,
): RequirementCodeLinkOutput {
  return {
    id: link.id,
    requirementId: link.requirementId,
    codeKey: link.codeKey,
    state: link.state,
    orphaned: link.orphanedAt !== null,
    origin: link.origin,
    proposedCommit: link.proposedCommit,
    provider:
      link.providerKind && link.providerModel
        ? { kind: link.providerKind, model: link.providerModel }
        : null,
    node: node
      ? { kind: node.kind, name: node.name, path: node.path ?? null, line: node.line ?? null }
      : null,
    createdAt: link.createdAt.toISO() ?? '',
    updatedAt: link.updatedAt.toISO() ?? '',
  }
}

/**
 * The link with this id if `user` owns its project, else null: callers answer 404 either way.
 * Ownership is the project's, as for every artifact of a project.
 */
export async function findOwnedRequirementLink(
  id: number,
  user: User,
): Promise<RequirementCodeLink | null> {
  const link = await RequirementCodeLink.find(id)
  if (!link) return null
  return (await findOwnedProject(link.projectId, user)) ? link : null
}

/**
 * Every link of the project, by requirement then id, each with the node it names when the
 * project's newest ready map holds it. The map is read only when there is a link to describe.
 */
export async function projectRequirementLinks(
  projectId: number,
): Promise<RequirementCodeLinksOutput> {
  const links = await RequirementCodeLink.query()
    .where('projectId', projectId)
    .orderBy('requirementId', 'asc')
    .orderBy('id', 'asc')
  const latest = await latestReadyCodeMap(projectId)
  if (!latest)
    return { codeMapId: null, links: links.map((link) => serializeRequirementLink(link)) }
  if (links.length === 0) return { codeMapId: latest.id, links: [] }
  const read = await readLinkableMap(latest)
  const nodes: ReadonlyMap<string, LinkNode> = read === 'no_graph' ? new Map() : read.nodes
  return {
    codeMapId: latest.id,
    links: links.map((link) => serializeRequirementLink(link, nodes.get(link.codeKey))),
  }
}

/** The requirement's links, by id, with their nodes from `nodes`. */
export async function requirementLinks(
  requirementId: number,
  nodes: ReadonlyMap<string, LinkNode>,
): Promise<RequirementCodeLinkOutput[]> {
  const links = await RequirementCodeLink.query()
    .where('requirementId', requirementId)
    .orderBy('id', 'asc')
  return links.map((link) => serializeRequirementLink(link, nodes.get(link.codeKey)))
}

/** Locks the requirement's row: the writes of its links run one at a time. */
async function lockRequirement(requirementId: number, trx: TransactionClientContract) {
  await Requirement.query({ client: trx }).where('id', requirementId).forUpdate().first()
}

/** The locks of a write that may change the requirement's confirmed links. */
async function lockConfirmedLinks(
  requirement: { id: number; projectId: number },
  trx: TransactionClientContract,
) {
  await lockProjectVerdicts(requirement.projectId, trx)
  await lockRequirement(requirement.id, trx)
}

const active = (links: readonly RequirementCodeLink[]) =>
  links.filter((link) => link.state !== RequirementLinkState.Dismissed).length

/**
 * Stores a model's proposal for one requirement: each key becomes a `proposed` link with the
 * map's commit and the provider, unless a link to it exists already (a proposed one is refreshed,
 * a confirmed or dismissed one is left as it is) or the requirement has no room left
 * (`REQUIREMENT_LINK_LIMITS`). `keys` are nodes of the newest ready map. Answers how many links
 * were stored or refreshed.
 */
export async function storeProposedLinks(
  requirement: Requirement,
  keys: readonly string[],
  proposal: { commit: string | null; provider: { kind: string; model: string } },
): Promise<number> {
  return db.transaction(async (trx) => {
    await lockRequirement(requirement.id, trx)
    const existing = await RequirementCodeLink.query({ client: trx }).where(
      'requirementId',
      requirement.id,
    )
    const byKey = new Map(existing.map((link) => [link.codeKey, link]))
    let held = active(existing)
    let stored = existing.length
    let written = 0
    const fields = {
      proposedCommit: proposal.commit,
      providerKind: proposal.provider.kind,
      providerModel: proposal.provider.model,
      orphanedAt: null,
    }
    for (const key of keys) {
      const link = byKey.get(key)
      if (link) {
        if (link.state !== RequirementLinkState.Proposed) continue
        link.useTransaction(trx).merge(fields)
        await link.save()
        written += 1
        continue
      }
      if (
        held >= REQUIREMENT_LINK_LIMITS.perRequirement ||
        stored >= REQUIREMENT_LINK_LIMITS.storedPerRequirement
      ) {
        continue
      }
      await RequirementCodeLink.create(
        {
          projectId: requirement.projectId,
          userId: requirement.userId,
          requirementId: requirement.id,
          codeKey: key,
          state: RequirementLinkState.Proposed,
          origin: RequirementLinkOrigin.Model,
          ...fields,
        },
        { client: trx },
      )
      held += 1
      stored += 1
      written += 1
    }
    return written
  })
}

/**
 * The owner links a node by hand: a new link is `confirmed` with `origin = owner`; one that
 * exists is confirmed (whoever made it). `full` when the requirement holds
 * `REQUIREMENT_LINK_LIMITS.perRequirement` links that are not dismissed, this one aside.
 */
export async function linkByHand(
  requirement: Requirement,
  codeKey: string,
): Promise<{ link: RequirementCodeLink; created: boolean } | 'full'> {
  return db.transaction(async (trx) => {
    await lockConfirmedLinks(requirement, trx)
    const existing = await RequirementCodeLink.query({ client: trx }).where(
      'requirementId',
      requirement.id,
    )
    const link = existing.find((row) => row.codeKey === codeKey)
    const others = existing.filter((row) => row.codeKey !== codeKey)
    if (active(others) >= REQUIREMENT_LINK_LIMITS.perRequirement) return 'full'
    if (link) {
      if (link.state !== RequirementLinkState.Confirmed) await markVerdictStale(requirement.id, trx)
      link.useTransaction(trx).merge({ state: RequirementLinkState.Confirmed, orphanedAt: null })
      await link.save()
      return { link, created: false }
    }
    if (existing.length >= REQUIREMENT_LINK_LIMITS.storedPerRequirement) return 'full'
    const created = await RequirementCodeLink.create(
      {
        projectId: requirement.projectId,
        userId: requirement.userId,
        requirementId: requirement.id,
        codeKey,
        state: RequirementLinkState.Confirmed,
        origin: RequirementLinkOrigin.Owner,
        orphanedAt: null,
        proposedCommit: null,
        providerKind: null,
        providerModel: null,
      },
      { client: trx },
    )
    await markVerdictStale(requirement.id, trx)
    return { link: created, created: true }
  })
}

/** Rows sent in one INSERT: PostgreSQL takes at most 65,535 parameters in a statement. */
const LINKS_PER_INSERT = 1_000

type DecidedLink = {
  codeKey: string
  state: typeof RequirementLinkState.Confirmed | typeof RequirementLinkState.Dismissed
  origin: RequirementLinkOrigin
}

/**
 * Stores what the owner decided about requirements made in `trx` (no other transaction sees them,
 * so no lock on their rows, and they have no verdict to make stale). The caller has checked the
 * links: distinct keys, within `REQUIREMENT_LINK_LIMITS`. Answers how many were stored.
 */
export async function insertDecidedLinks(
  links: readonly { requirement: Requirement; codeLinks: readonly DecidedLink[] }[],
  trx: TransactionClientContract,
): Promise<number> {
  const now = new Date()
  const rows = links.flatMap(({ requirement, codeLinks }) =>
    codeLinks.map(({ codeKey, state, origin }) => ({
      project_id: requirement.projectId,
      user_id: requirement.userId,
      requirement_id: requirement.id,
      code_key: codeKey,
      state,
      origin,
      created_at: now,
      updated_at: now,
    })),
  )
  for (let start = 0; start < rows.length; start += LINKS_PER_INSERT) {
    await trx
      .insertQuery()
      .table('requirement_code_links')
      .multiInsert(rows.slice(start, start + LINKS_PER_INSERT))
  }
  return rows.length
}

/**
 * Links requirements made in `trx` to the nodes the owner accepted them with: `confirmed`,
 * `origin = owner`, the first `REQUIREMENT_LINK_LIMITS.perRequirement` keys of each. `codeKeys` are
 * distinct nodes of the newest ready map. Answers how many links were stored.
 */
export async function linkNewRequirements(
  links: readonly { requirement: Requirement; codeKeys: readonly string[] }[],
  trx: TransactionClientContract,
): Promise<number> {
  return insertDecidedLinks(
    links.map(({ requirement, codeKeys }) => ({
      requirement,
      codeLinks: codeKeys.slice(0, REQUIREMENT_LINK_LIMITS.perRequirement).map((codeKey) => ({
        codeKey,
        state: RequirementLinkState.Confirmed,
        origin: RequirementLinkOrigin.Owner,
      })),
    })),
    trx,
  )
}

/**
 * The owner confirms or dismisses a link. `full` when confirming a dismissed link would pass
 * `REQUIREMENT_LINK_LIMITS.perRequirement`; `gone` when it was deleted meanwhile.
 */
export async function decideLink(
  link: RequirementCodeLink,
  state: typeof RequirementLinkState.Confirmed | typeof RequirementLinkState.Dismissed,
): Promise<RequirementCodeLink | 'full' | 'gone'> {
  return db.transaction(async (trx) => {
    await lockConfirmedLinks({ id: link.requirementId, projectId: link.projectId }, trx)
    // Read again under the lock: another request may have decided it meanwhile.
    const current = await RequirementCodeLink.query({ client: trx }).where('id', link.id).first()
    if (!current) return 'gone'
    if (
      current.state === RequirementLinkState.Dismissed &&
      state !== RequirementLinkState.Dismissed
    ) {
      const others = await RequirementCodeLink.query({ client: trx })
        .where('requirementId', current.requirementId)
        .whereNot('id', current.id)
      if (active(others) >= REQUIREMENT_LINK_LIMITS.perRequirement) return 'full'
    }
    if (
      state !== current.state &&
      [state, current.state].includes(RequirementLinkState.Confirmed)
    ) {
      await markVerdictStale(current.requirementId, trx)
    }
    current.useTransaction(trx).merge({ state })
    await current.save()
    return current
  })
}

/** Deletes a link; one deleted meanwhile changes nothing. */
export async function removeLink(link: RequirementCodeLink): Promise<void> {
  await db.transaction(async (trx) => {
    await lockConfirmedLinks({ id: link.requirementId, projectId: link.projectId }, trx)
    const current = await RequirementCodeLink.query({ client: trx }).where('id', link.id).first()
    if (!current) return
    if (current.state === RequirementLinkState.Confirmed) {
      await markVerdictStale(current.requirementId, trx)
    }
    await current.useTransaction(trx).delete()
  })
}

/**
 * After a new ready map of the project: a link whose node the map does not hold is orphaned (its
 * state stays), one whose node is back is not any more. `has` says whether the map holds a key.
 * Answers how many links changed.
 */
export async function syncLinkOrphans(
  projectId: number,
  has: (key: string) => boolean,
): Promise<{ orphaned: number; back: number }> {
  const links = await RequirementCodeLink.query()
    .where('projectId', projectId)
    .select('id', 'codeKey', 'orphanedAt')
  const gone = links.filter((link) => link.orphanedAt === null && !has(link.codeKey))
  const back = links.filter((link) => link.orphanedAt !== null && has(link.codeKey))
  if (gone.length) {
    await RequirementCodeLink.query()
      .whereIn(
        'id',
        gone.map((link) => link.id),
      )
      .whereNull('orphanedAt')
      .update({ orphanedAt: new Date(), updatedAt: new Date() })
  }
  if (back.length) {
    await RequirementCodeLink.query()
      .whereIn(
        'id',
        back.map((link) => link.id),
      )
      .update({ orphanedAt: null, updatedAt: new Date() })
  }
  return { orphaned: gone.length, back: back.length }
}
