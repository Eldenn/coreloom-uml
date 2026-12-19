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

/** Each operation of the drift as a change of `packages/uml`, with its fixed rationale. */
export function driftChanges(operations: readonly DriftOperation[]): ModelChangeInput[] {
  return operations.map(driftChange)
}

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

/**
 * The changes `createProposal` can store, judged by the same `checkProposal` first: at most
 * `MODEL_CHANGE_LIMITS.changesPerBatch` (the first ones, creations coming first), never one whose
 * values look like a secret (a folder named like a token would refuse the whole batch), and none
 * the check refuses, with what then names an element no longer created (dropped at the next
 * round). A map is a stranger's text: what it cannot say as a change is left out, never cut.
 */
export function storableChanges(
  model: ArchitectureModel,
  changes: readonly ModelChangeInput[],
): ModelChangeInput[] {
  let kept = changes
    .slice(0, MODEL_CHANGE_LIMITS.changesPerBatch)
    .filter((change) => secretLikeInput(change) === null)
  // Each round drops at least one change, so it ends within as many rounds as there are changes.
  for (let round = 0; round <= MODEL_CHANGE_LIMITS.changesPerBatch && kept.length; round += 1) {
    const judged = checkProposal(
      model,
      { summary: DRIFT_SUMMARY, changes: kept },
      { origin: ProposalOrigin.Code, views: new Map() },
    )
    const refused = new Set(
      judged.problems.flatMap((problem) => (problem.index === undefined ? [] : [problem.index])),
    )
    if (refused.size === 0) return kept
    kept = kept.filter((_, index) => !refused.has(index))
  }
  return kept
}

/** The base map (O3): the pending code proposal's, else the newest earlier map of the lane. */
async function baseMap(codeMap: CodeMap & { branch: string }): Promise<CodeMap | null> {
  const pending = await ArchitectureProposal.query()
    .where('projectId', codeMap.projectId)
    .where('origin', ProposalOrigin.Code)
    .where('status', ProposalStatus.Pending)
    .where('branch', codeMap.branch)
    .whereNotNull('baseCodeMapId')
    .first()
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
  const query = readyQuery().where('branch', codeMap.branch).where('id', '<', codeMap.id)
  if (codeMap.repositoryUrl === null) query.whereNull('repositoryUrl')
  else query.where('repositoryUrl', codeMap.repositoryUrl)
  return query.orderBy('id', 'desc').first()
}

/**
 * Computes the drift of a ready map and stores it as a code proposal through `createProposal`
 * (which supersedes the pending one of the branch and drops what the owner refused). Does
 * nothing unless `architecture-model`, `architecture-agents` and `code-maps` are on for the map's
 * owner and the project holds a code link; the first map of a lane is its baseline. A second run
 * for the same map stores nothing.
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

  const proposals = await ArchitectureProposal.query()
    .where('projectId', project.id)
    .where('origin', ProposalOrigin.Code)
    .where((query) => query.where('codeMapId', codeMap.id).orWhere('branch', branch))
    .select('id', 'codeMapId')
  if (proposals.some((proposal) => proposal.codeMapId === codeMap.id))
    return { outcome: DriftOutcome.Already }
  // A run that comes after a newer map of the branch already proposed would supersede it.
  if (proposals.some((proposal) => (proposal.codeMapId ?? 0) > codeMap.id))
    return { outcome: DriftOutcome.Superseded }

  const links = await projectCodeLinks(project.id)
  if (links.length === 0) return { outcome: DriftOutcome.NoLink }
  const base = await baseMap(codeMap as CodeMap & { branch: string })
  if (!base?.storageKey) return { outcome: DriftOutcome.Baseline }

  const [previous, next]: CodeMapValue[] = await Promise.all([
    readCodeMapFile(base.storageKey),
    readCodeMapFile(codeMap.storageKey),
  ])
  const state = await readModelState(project.id)
  const keyOf = new Map(state.elements.map((element) => [element.id, element.key]))
  const operations = computeArchitectureDrift({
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
  const changes = storableChanges(state.model, driftChanges(operations))
  if (changes.length === 0) return { outcome: DriftOutcome.NoDrift }

  const result = await createProposal(
    project,
    { summary: DRIFT_SUMMARY, changes },
    {
      origin: ProposalOrigin.Code,
      codeMapId: codeMap.id,
      baseCodeMapId: base.id,
      branch,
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
