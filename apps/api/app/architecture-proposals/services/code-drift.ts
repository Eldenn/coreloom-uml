import logger from '@adonisjs/core/services/logger'
import {
  type CodeMap as CodeMapValue,
  computeArchitectureDrift,
  type DriftOperation,
} from '@coreloom-uml/codemap'
import {
  type ArchitectureModel,
  checkProposal,
  impliedRelations,
  MODEL_CHANGE_LIMITS,
  type ModelChangeInput,
  secretLikeInput,
} from '@coreloom-uml/uml'
import {
  DRIFT_RATIONALES,
  DRIFT_SUMMARY,
  DriftOutcome,
} from '#app/architecture-proposals/constants/code-drift'
import { ProposalOrigin, ProposalStatus } from '#app/architecture-proposals/constants/proposal'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import { type CodeLane, whereCodeLane } from '#app/architecture-proposals/services/proposal-lanes'
import { readModelState } from '#app/architecture-proposals/services/proposal-state'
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
export type DriftRun = { outcome: DriftOutcome; proposalId?: number; operations?: number }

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
 * The domains of new-domain operations whose RAW source (the folder's name and path as the map
 * says them, its key) or whose derived key and label, separators put back, look like a secret:
 * none of their operations is stored, since what is derived from them no longer looks like what
 * it was made from (a label "Sk proj …" passes `secretLikeInput`).
 */
function secretDomains(operations: readonly DriftOperation[]): Set<string> {
  const flagged = new Set<string>()
  for (const operation of operations) {
    if (operation.op !== 'create_element' && operation.op !== 'link_code') continue
    const { source } = operation
    if (flagged.has(source.domainKey)) continue
    const texts = [
      ...[source.name, source.path, source.domainKey].flatMap(scanSlices),
      ...(operation.op === 'create_element'
        ? [operation.key, operation.label].flatMap(separatorVariants)
        : []),
    ]
    if (secretLikeInput(texts) !== null) flagged.add(source.domainKey)
  }
  return flagged
}

/**
 * The operations of the drift as units that stand or go whole: a creation and the `link_code`
 * of the element it creates are one unit (S1), anything else is a unit of its own. The units of a
 * domain whose source looks like a secret are left out, and so is a relation to or from an
 * element such a domain would have created.
 */
function driftUnits(operations: readonly DriftOperation[]): ModelChangeInput[][] {
  const flagged = secretDomains(operations)
  const lostKeys = new Set(
    operations.flatMap((operation) =>
      operation.op === 'create_element' && flagged.has(operation.source.domainKey)
        ? [operation.key]
        : [],
    ),
  )
  const units: ModelChangeInput[][] = []
  for (let i = 0; i < operations.length; i += 1) {
    const operation = operations[i] as DriftOperation
    if (
      (operation.op === 'create_element' || operation.op === 'link_code') &&
      flagged.has(operation.source.domainKey)
    )
      continue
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
      units.push([driftChange(operation), driftChange(next)])
      i += 1
    } else units.push([driftChange(operation)])
  }
  return units
}

/**
 * The changes `createProposal` can store, judged by the same `checkProposal` first: never one of
 * a domain whose source looks like a secret (`driftUnits`), at most
 * `MODEL_CHANGE_LIMITS.changesPerBatch` (the first units, a creation never apart from its link),
 * never one whose values look like a secret (a folder named like a token would refuse the whole
 * batch), and none the check refuses, with the rest of its unit and what then names an element no
 * longer created (dropped at the next round). A map is a stranger's text: what it cannot say as a
 * change is left out, never cut.
 */
export function storableChanges(
  model: ArchitectureModel,
  operations: readonly DriftOperation[],
): ModelChangeInput[] {
  let units: ModelChangeInput[][] = []
  let size = 0
  for (const unit of driftUnits(operations)) {
    if (size + unit.length > MODEL_CHANGE_LIMITS.changesPerBatch) break
    if (unit.some((change) => secretLikeInput(change) !== null)) continue
    units.push(unit)
    size += unit.length
  }
  // Each round drops at least one unit, so it ends within as many rounds as there are changes.
  for (let round = 0; round <= MODEL_CHANGE_LIMITS.changesPerBatch && units.length; round += 1) {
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
  return units.flat()
}

/** The base map (O3): the pending code proposal's of the lane, else its newest earlier map. */
async function baseMap(codeMap: CodeMap, lane: CodeLane): Promise<CodeMap | null> {
  const pending = await whereCodeLane(
    ArchitectureProposal.query()
      .where('projectId', codeMap.projectId)
      .where('status', ProposalStatus.Pending)
      .whereNotNull('baseCodeMapId'),
    lane,
  ).first()
  const readyQuery = () =>
    CodeMap.query()
      .where('projectId', codeMap.projectId)
      .where('status', CodeMapStatus.Ready)
      .whereNotNull('storageKey')
      .whereNot('id', codeMap.id)
  if (pending?.baseCodeMapId) {
    const base = await readyQuery().where('id', pending.baseCodeMapId).first()
    if (base) return base
  }
  const query = readyQuery()
    .where('branch', lane.branch ?? '')
    .where('id', '<', codeMap.id)
  if (lane.repositoryUrl === null) query.whereNull('repositoryUrl')
  else query.where('repositoryUrl', lane.repositoryUrl)
  return query.orderBy('id', 'desc').first()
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
  const lane: CodeLane = { repositoryUrl: codeMap.repositoryUrl, branch }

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
  const base = await baseMap(codeMap, lane)
  if (!base?.storageKey) return { outcome: DriftOutcome.Baseline }

  const [previous, next]: CodeMapValue[] = await Promise.all([
    readCodeMapFile(base.storageKey),
    readCodeMapFile(codeMap.storageKey),
  ])
  const state = await readModelState(project.id)
  const keyOf = new Map(state.elements.map((element) => [element.id, element.key]))
  const { operations } = computeArchitectureDrift({
    previous,
    next,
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
  const changes = storableChanges(state.model, operations)
  if (changes.length === 0) return { outcome: DriftOutcome.NoDrift }

  const result = await createProposal(
    project,
    { summary: DRIFT_SUMMARY, changes },
    {
      origin: ProposalOrigin.Code,
      codeMapId: codeMap.id,
      baseCodeMapId: base.id,
      branch,
      repositoryUrl: codeMap.repositoryUrl,
      commitSha: codeMap.commitSha,
    },
  )
  if (result.ok) {
    return {
      outcome: DriftOutcome.Stored,
      proposalId: result.proposal.id,
      operations: result.kept.length,
    }
  }
  if (result.reason === 'empty') return { outcome: DriftOutcome.Empty, operations: 0 }
  if (result.reason === 'outdated') return { outcome: DriftOutcome.Superseded }
  logger.warn(
    {
      codeMapId: codeMap.id,
      reason: result.reason,
      problems: result.reason === 'invalid' ? result.problems.map((problem) => problem.code) : [],
    },
    'architecture drift not stored',
  )
  return { outcome: DriftOutcome.Refused }
}
