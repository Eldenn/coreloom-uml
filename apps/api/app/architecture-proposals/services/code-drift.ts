import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import {
  type CodeMap as CodeMapValue,
  computeArchitectureDrift,
  type DriftOperation,
  type DriftSource,
  driftLabel,
  driftModelKey,
} from '@coreloom-uml/codemap'
import {
  type ArchitectureModel,
  checkProposal,
  impliedRelations,
  MODEL_CHANGE_LIMITS,
  type ModelChangeInput,
  modelChangeSchema,
  secretLikeInput,
} from '@coreloom-uml/uml'
import {
  DRIFT_LIMITS,
  DRIFT_RATIONALES,
  DRIFT_SUMMARY,
  DriftOutcome,
} from '#app/architecture-proposals/constants/code-drift'
import {
  ProposalItemStatus,
  ProposalOrigin,
  ProposalStatus,
} from '#app/architecture-proposals/constants/proposal'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import {
  type CodeLane,
  laneOf,
  laneRepository,
  whereCodeLane,
} from '#app/architecture-proposals/services/proposal-lanes'
import { blockingRefusals } from '#app/architecture-proposals/services/proposal-refusals'
import {
  fingerprintVariants,
  type ProjectModelState,
  readModelState,
} from '#app/architecture-proposals/services/proposal-state'
import { createProposal } from '#app/architecture-proposals/services/proposal-writes'
import { CodeMapStatus } from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import { readCodeMapFile } from '#app/code-maps/services/code-map-storage'
import { codeLinksEnabled, projectCodeLinks } from '#app/model/services/element-code-links'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'

/*
 * The architecture drift of a ready code map (`origin: code` proposals): what changed in the code
 * since the project's base map of the same repository and branch, compared with the model and its
 * code links by `computeArchitectureDrift` (`packages/codemap`), a pure function. No model call,
 * no sandbox, no source code: only the two stored maps, the model and `model_element_code_links`.
 *
 * A map without a branch is never compared (`no_branch`): nothing says which earlier map it
 * follows (a detached checkout in CI, an upload without its branch), and comparing it with the
 * newest map of any branch would propose the differences between two lines of work as drift.
 */

/** What one run did, for the job's log line: ids and counts only. */
/** `truncated`: operations left out past the batch's size (counted in the job's log). */
export type DriftRun = {
  outcome: DriftOutcome
  proposalId?: number
  operations?: number
  truncated?: number
  /** Operations a truncated proposal left out, lost with its base (said once). */
  truncatedLost?: number
}

/** An operation of the drift as a change of `packages/uml`, with its fixed rationale. */
function driftChange(operation: DriftOperation): ModelChangeInput {
  switch (operation.op) {
    case 'create_element':
      return {
        op: 'create_element',
        key: operation.key,
        kind: operation.kind,
        parentKey: operation.parentKey,
        label: operation.label,
        rationale: DRIFT_RATIONALES.createElement,
        evidence: operation.evidence,
      }
    case 'link_code':
      return {
        op: 'link_code',
        key: operation.key,
        codeKeyPattern: operation.codeKeyPattern,
        match: operation.match,
        rationale:
          operation.reason === 'created'
            ? DRIFT_RATIONALES.linkCreated
            : DRIFT_RATIONALES.linkByName,
        evidence: operation.evidence,
      }
    case 'create_relation':
      return {
        op: 'create_relation',
        fromKey: operation.fromKey,
        toKey: operation.toKey,
        label: operation.label,
        rationale: DRIFT_RATIONALES.createRelation,
        evidence: operation.evidence,
      }
    case 'remove_relation':
      return {
        op: 'remove_relation',
        fromKey: operation.fromKey,
        toKey: operation.toKey,
        label: operation.label,
        rationale: DRIFT_RATIONALES.removeRelation,
        evidence: operation.evidence,
      }
    case 'deprecate_element':
      return {
        op: 'deprecate_element',
        key: operation.key,
        rationale: DRIFT_RATIONALES.deprecateElement,
        evidence: operation.evidence,
      }
  }
}

/** Strings longer than this are not read by `secretLikeInput`: a raw name is read in slices. */
const SECRET_SCAN_SLICE = 1000

/** `text` and its slices of `SECRET_SCAN_SLICE` (overlapping by half), for `secretLikeInput`. */
function scanSlices(text: string): string[] {
  if (text.length <= SECRET_SCAN_SLICE) return [text]
  const out: string[] = []
  const step = SECRET_SCAN_SLICE / 2
  for (let at = 0; at < text.length; at += step) out.push(text.slice(at, at + SECRET_SCAN_SLICE))
  return out
}

/**
 * What a derived text (a key, a label) would say with its separators put back: `driftModelKey`
 * and `driftLabel` turn `-` and `.` into `_` or a space, after which a token no longer looks like
 * one. Read as well as the raw source, never stored.
 */
function separatorVariants(text: string): string[] {
  return [' ', '_'].flatMap((from) => ['-', '_', '.'].map((to) => text.replaceAll(from, to)))
}

/**
 * Whether a new domain looks like a secret: its RAW source (the folder's name and path as the map
 * says them, its key), or the key and label the drift derives from its name with their separators
 * put back (a label "Sk proj …" passes `secretLikeInput` on its own).
 */
function isSecretSource(source: DriftSource): boolean {
  const texts = [
    ...[source.name, source.path, source.domainKey].flatMap(scanSlices),
    ...[driftModelKey(source.name, NO_KEYS), driftLabel(source.name)].flatMap(separatorVariants),
  ]
  return secretLikeInput(texts) !== null
}

const NO_KEYS: ReadonlySet<string> = new Set()

/**
 * The keys of `next`'s new domains (not in `previous`) that look like a secret
 * (`isSecretSource`): given to the drift as `skipDomains`, so they take no place in its own
 * window. Linear in the map's size.
 */
export function secretNewDomains(previous: CodeMapValue, next: CodeMapValue): Set<string> {
  const known = new Set(previous.nodes.map((node) => node.key))
  const flagged = new Set<string>()
  for (const node of next.nodes) {
    if (node.kind !== 'domain' || node.path === undefined || known.has(node.key)) continue
    const name = node.path.slice(node.path.lastIndexOf('/') + 1)
    if (isSecretSource({ domainKey: node.key, path: node.path, name })) flagged.add(node.key)
  }
  return flagged
}

/**
 * The domains of new-domain operations whose source looks like a secret (`isSecretSource`), or
 * whose key and label as the operation carries them do: none of their operations is stored.
 */
function secretDomains(operations: readonly DriftOperation[]): Set<string> {
  const flagged = new Set<string>()
  for (const operation of operations) {
    if (operation.op !== 'create_element' && operation.op !== 'link_code') continue
    const { source } = operation
    if (flagged.has(source.domainKey)) continue
    const derived =
      operation.op === 'create_element'
        ? [operation.key, operation.label].flatMap(separatorVariants)
        : []
    if (isSecretSource(source) || secretLikeInput(derived) !== null) flagged.add(source.domainKey)
  }
  return flagged
}

/**
 * What the owner refused that still blocks (`blockingRefusals`), for the drift to leave out
 * before its windows rather than after (`createProposal` drops it again under its lock): the
 * fingerprints, and the domains whose `link_code` of a code proposal was refused, so a refused
 * domain never takes the place of the next ones. Bounded: only refused links to `newDomains`
 * (the new domains of the map, read in slices of `DRIFT_LIMITS.refusalKeysPerQuery`, the keys
 * compared in SQL) and at most `DRIFT_LIMITS.refusedLinksRead` of them, the newest first; a
 * refusal past that bound only loses its place-keeping (`createProposal` still drops it).
 */
async function ownerRefusals(
  projectId: number,
  state: ProjectModelState,
  newDomains: readonly string[],
): Promise<DriftRefusals & { domains: Set<string> }> {
  return db.transaction(async (trx) => {
    const hashes = await blockingRefusals(projectId, state, trx)
    const idByKey = new Map(state.elements.map((element) => [element.key, element.id]))
    const domains = new Set<string>()
    if (hashes.size === 0 || newDomains.length === 0) return { hashes, idByKey, domains }
    let read = 0
    for (
      let at = 0;
      at < newDomains.length && read < DRIFT_LIMITS.refusedLinksRead;
      at += DRIFT_LIMITS.refusalKeysPerQuery
    ) {
      const keys = newDomains.slice(at, at + DRIFT_LIMITS.refusalKeysPerQuery)
      const links = await ArchitectureProposalItem.query({ client: trx })
        .where('projectId', projectId)
        .where('op', 'link_code')
        .where('status', ProposalItemStatus.Rejected)
        .whereIn(db.raw(`change->>'codeKeyPattern'`), keys)
        .whereIn(
          'architectureProposalId',
          ArchitectureProposal.query({ client: trx })
            .where('projectId', projectId)
            .where('origin', ProposalOrigin.Code)
            .select('id'),
        )
        .orderBy('id', 'desc')
        .limit(DRIFT_LIMITS.refusedLinksRead - read)
        .select('change')
      read += links.length
      for (const { change } of links) {
        if (change.op !== 'link_code') continue
        if (fingerprintVariants(change, idByKey).some((hash) => hashes.has(hash)))
          domains.add(change.codeKeyPattern)
      }
    }
    return { hashes, idByKey, domains }
  })
}

/** The owner's blocking refusals, as `storableChanges` reads them. */
export type DriftRefusals = {
  hashes: ReadonlySet<string>
  idByKey: ReadonlyMap<string, number>
}

/** Whether the owner refused `change` (any of its fingerprints, elements by id or by key). */
function isRefused(change: ModelChangeInput, refusals: DriftRefusals | undefined): boolean {
  if (!refusals || refusals.hashes.size === 0) return false
  const parsed = modelChangeSchema.safeParse(change)
  return (
    parsed.success &&
    fingerprintVariants(parsed.data, refusals.idByKey).some((hash) => refusals.hashes.has(hash))
  )
}

/** A unit of the drift: changes that stand or go whole, and whether they are a new domain's. */
type DriftUnit = { changes: ModelChangeInput[]; domain: boolean }

/**
 * The operations of the drift as units that stand or go whole: a creation and the `link_code`
 * of the element it creates are one unit (S1), anything else is a unit of its own. The units of a
 * domain whose source looks like a secret are left out, and so is a relation to or from an
 * element such a domain would have created.
 */
function driftUnits(operations: readonly DriftOperation[]): DriftUnit[] {
  const flagged = secretDomains(operations)
  const lostKeys = new Set(
    operations.flatMap((operation) =>
      operation.op === 'create_element' && flagged.has(operation.source.domainKey)
        ? [operation.key]
        : [],
    ),
  )
  const units: DriftUnit[] = []
  for (let i = 0; i < operations.length; i += 1) {
    const operation = operations[i] as DriftOperation
    const domain = operation.op === 'create_element' || operation.op === 'link_code'
    if (domain && flagged.has(operation.source.domainKey)) continue
    if (
      operation.op === 'create_relation' &&
      (lostKeys.has(operation.fromKey) || lostKeys.has(operation.toKey))
    )
      continue
    const next = operations[i + 1]
    if (
      operation.op === 'create_element' &&
      next?.op === 'link_code' &&
      next.reason === 'created' &&
      next.key === operation.key
    ) {
      units.push({ changes: [driftChange(operation), driftChange(next)], domain })
      i += 1
    } else units.push({ changes: [driftChange(operation)], domain })
  }
  return units
}

/**
 * What of a drift `createProposal` is given, and how many operations the batch left out.
 * `truncated` counts the operations past the batch's size (here and in the drift itself).
 */
export type StorableDrift = { changes: ModelChangeInput[]; truncated: number }

/**
 * The changes `createProposal` can store, judged by the same `checkProposal` first. In order:
 * - never one of a domain whose source looks like a secret (`driftUnits`), screened before the
 *   cut, so a screened domain takes no place;
 * - never one whose values look like a secret (a folder named like a token would refuse the whole
 *   batch), nor a unit of which the owner refused a change (`refusals`: `createProposal` would
 *   drop it after the cut, its place lost);
 * - the batch's size cut by units (a creation never apart from its link): new domains take at
 *   most half of `MODEL_CHANGE_LIMITS.changesPerBatch`, the other kinds (relations,
 *   deprecations) the rest, so new domains never starve them; a unit that does not fit is
 *   counted in `truncated` and a smaller one after it may still be taken;
 * - none the check refuses, with the rest of its unit and what then names an element no longer
 *   created (dropped at the next round).
 * A map is a stranger's text: what it cannot say as a change is left out, never cut.
 */
export function storableChanges(
  model: ArchitectureModel,
  operations: readonly DriftOperation[],
  refusals?: DriftRefusals,
): StorableDrift {
  const total = MODEL_CHANGE_LIMITS.changesPerBatch
  const domainBudget = Math.floor(total / 2)
  const candidates = driftUnits(operations).filter(
    (unit) =>
      unit.changes.every((change) => secretLikeInput(change) === null) &&
      !unit.changes.some((change) => isRefused(change, refusals)),
  )
  const taken = new Set<DriftUnit>()
  let domainSize = 0
  let size = 0
  let truncated = 0
  for (const unit of candidates) {
    if (!unit.domain) continue
    if (domainSize + unit.changes.length > domainBudget) {
      truncated += unit.changes.length
      continue
    }
    taken.add(unit)
    domainSize += unit.changes.length
  }
  size = domainSize
  for (const unit of candidates) {
    if (unit.domain) continue
    if (size + unit.changes.length > total) {
      truncated += unit.changes.length
      continue
    }
    taken.add(unit)
    size += unit.changes.length
  }
  let units = candidates.filter((unit) => taken.has(unit)).map((unit) => unit.changes)
  // Each round drops at least one unit, so it ends within as many rounds as there are changes.
  for (let round = 0; round <= total && units.length; round += 1) {
    const unitAt = units.flatMap((unit, index) => unit.map(() => index))
    const judged = checkProposal(
      model,
      { summary: DRIFT_SUMMARY, changes: units.flat() },
      { origin: ProposalOrigin.Code, views: new Map() },
    )
    const refused = new Set(
      judged.problems.flatMap((problem) =>
        problem.index === undefined ? [] : [unitAt[problem.index] ?? -1],
      ),
    )
    if (refused.size === 0) break
    units = units.filter((_, index) => !refused.has(index))
  }
  return { changes: units.flat(), truncated }
}

/** What `baseMap` found. */
type LaneBase = {
  base: CodeMap | null
  /** The pending proposal's base is gone: nothing is computed. */
  gone: boolean
  /** The latest proposal left operations out and its base is reused: it ends the reuse. */
  reusedFrom?: ArchitectureProposal
  /** The latest proposal left operations out but its base is gone: they are lost. */
  lostFrom?: ArchitectureProposal
}

/**
 * The base map (O3) of the lane:
 * - with a pending code proposal, its base; when that base is gone (`base_code_map_id` set to
 *   null by its deletion), `gone`: the drift is not computed from another map, so that proposal
 *   is not superseded by a drift that would no longer propose again what it held;
 * - else, when the lane's latest code proposal left operations out (`truncated > 0`), its base if
 *   it still exists (`reusedFrom`): what was decided is no longer proposed (applied, or refused:
 *   O2), what was left out comes now; if it is gone, what was left out is lost (`lostFrom`);
 * - else the lane's newest earlier map.
 */
async function baseMap(codeMap: CodeMap, lane: CodeLane): Promise<LaneBase> {
  const latest = await whereCodeLane(
    ArchitectureProposal.query().where('projectId', codeMap.projectId),
    lane,
  )
    .orderBy('id', 'desc')
    .first()
  const readyQuery = () =>
    CodeMap.query()
      .where('projectId', codeMap.projectId)
      .where('status', CodeMapStatus.Ready)
      .whereNotNull('storageKey')
      .whereNot('id', codeMap.id)
  const baseOf = async (proposal: ArchitectureProposal) =>
    proposal.baseCodeMapId ? await readyQuery().where('id', proposal.baseCodeMapId).first() : null
  if (latest?.status === ProposalStatus.Pending) {
    const base = await baseOf(latest)
    return { base, gone: base === null }
  }
  let lostFrom: ArchitectureProposal | undefined
  if (latest && latest.truncated > 0) {
    const base = await baseOf(latest)
    if (base) return { base, gone: false, reusedFrom: latest }
    lostFrom = latest
  }
  // The maps of a project are few (`CODE_MAP_LIMITS.perProject`): their repositories are compared
  // in their lane form (`laneRepository`), as stored on the proposals.
  const earlier = await readyQuery()
    .where('branch', lane.branch ?? '')
    .where('id', '<', codeMap.id)
    .orderBy('id', 'desc')
  return {
    base: earlier.find((map) => laneRepository(map.repositoryUrl) === lane.repositoryUrl) ?? null,
    gone: false,
    lostFrom,
  }
}

/** Marks a truncated proposal's left-out operations as no longer to come (`truncated = 0`). */
async function endTruncation(proposal: ArchitectureProposal | undefined) {
  if (!proposal) return
  await ArchitectureProposal.query().where('id', proposal.id).update({ truncated: 0 })
}

/**
 * Computes the drift of a ready map and stores it as a code proposal through `createProposal`
 * (which supersedes the pending one of the lane, refuses a map older than one its lane proposed,
 * and drops what the owner refused). The lane is the map's repository and branch (`CodeLane`).
 * Does nothing unless `architecture-model`, `architecture-agents` and `code-maps` are on for the
 * map's owner and the project holds a code link; the first map of a lane is its baseline. A second
 * run for the same map stores nothing.
 */
export async function computeMapDrift(codeMapId: number): Promise<DriftRun> {
  const codeMap = await CodeMap.find(codeMapId)
  if (!codeMap || codeMap.status !== CodeMapStatus.Ready || !codeMap.storageKey)
    return { outcome: DriftOutcome.Missing }
  const [owner, project] = await Promise.all([
    User.find(codeMap.userId),
    Project.find(codeMap.projectId),
  ])
  if (!owner || !project) return { outcome: DriftOutcome.Missing }
  if (!(await codeLinksEnabled(owner))) return { outcome: DriftOutcome.Off }
  const branch = codeMap.branch
  if (branch === null) return { outcome: DriftOutcome.NoBranch }
  const lane = laneOf({ repositoryUrl: codeMap.repositoryUrl, branch })

  if (await ArchitectureProposal.query().where('codeMapId', codeMap.id).first())
    return { outcome: DriftOutcome.Already }
  // A run that comes after a newer map of the lane already proposed would supersede it (checked
  // again by `createProposal` under the project's lock, for two runs at once).
  const newer = await whereCodeLane(
    ArchitectureProposal.query().where('projectId', project.id).where('codeMapId', '>', codeMap.id),
    lane,
  ).first()
  if (newer) return { outcome: DriftOutcome.Superseded }

  const links = await projectCodeLinks(project.id)
  if (links.length === 0) return { outcome: DriftOutcome.NoLink }
  const { base, gone, reusedFrom, lostFrom } = await baseMap(codeMap, lane)
  if (gone) return { outcome: DriftOutcome.BaseGone }
  // What a truncated proposal left out is lost with its base: said once, in this run's result.
  await endTruncation(lostFrom)
  const lost = lostFrom ? { truncatedLost: lostFrom.truncated } : {}
  if (!base?.storageKey) return { outcome: DriftOutcome.Baseline, ...lost }

  const [previous, next]: CodeMapValue[] = await Promise.all([
    readCodeMapFile(base.storageKey),
    readCodeMapFile(codeMap.storageKey),
  ])
  const known = new Set(previous.nodes.map((node) => node.key))
  const newDomains = next.nodes
    .filter((node) => node.kind === 'domain' && !known.has(node.key))
    .map((node) => node.key)
  const state = await readModelState(project.id)
  const refusals = await ownerRefusals(project.id, state, newDomains)
  // Screened before the drift's own window: a secret-named domain takes no place in it.
  const skipDomains = new Set([...refusals.domains, ...secretNewDomains(previous, next)])
  const keyOf = new Map(state.elements.map((element) => [element.id, element.key]))
  const drift = computeArchitectureDrift({
    previous,
    next,
    skipDomains,
    model: {
      elements: state.model.elements.map(({ key, kind, label, parentKey, status }) => ({
        key,
        kind,
        label,
        parentKey: parentKey ?? null,
        status,
      })),
      relations: state.model.relations.map(({ fromKey, toKey, label }) => ({
        fromKey,
        toKey,
        label,
      })),
      implied: impliedRelations(state.model).map(({ fromKey, toKey }) => ({ fromKey, toKey })),
    },
    links: links.flatMap((link) => {
      const elementKey = keyOf.get(link.owner)
      return elementKey === undefined ? [] : [{ elementKey, pattern: link.pattern }]
    }),
  })
  const storable = storableChanges(state.model, drift.operations, refusals)
  const { changes } = storable
  /** Operations left out past the batch's size, by the drift and by the cut. */
  const truncated = drift.truncated + storable.truncated
  // A computation from a reused base that stores nothing, with nothing left out, ends the reuse:
  // the next map is compared with this one.
  const settle = async (outcome: DriftOutcome, run: Partial<DriftRun> = {}): Promise<DriftRun> => {
    if (truncated === 0) await endTruncation(reusedFrom)
    return { outcome, ...run, truncated, ...lost }
  }
  if (changes.length === 0) return settle(DriftOutcome.NoDrift)

  const result = await createProposal(
    project,
    { summary: DRIFT_SUMMARY, changes },
    {
      origin: ProposalOrigin.Code,
      codeMapId: codeMap.id,
      baseCodeMapId: base.id,
      branch,
      repositoryUrl: lane.repositoryUrl,
      truncated,
      commitSha: codeMap.commitSha,
    },
  )
  if (result.ok) {
    return {
      outcome: DriftOutcome.Stored,
      proposalId: result.proposal.id,
      operations: result.kept.length,
      truncated,
      ...lost,
    }
  }
  if (result.reason === 'empty') return settle(DriftOutcome.Empty, { operations: 0 })
  if (result.reason === 'outdated') return { outcome: DriftOutcome.Superseded, ...lost }
  logger.warn(
    {
      codeMapId: codeMap.id,
      reason: result.reason,
      problems: result.reason === 'invalid' ? result.problems.map((problem) => problem.code) : [],
    },
    'architecture drift not stored',
  )
  return { outcome: DriftOutcome.Refused, ...lost }
}
