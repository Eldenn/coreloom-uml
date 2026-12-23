import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type AiRun from '#app/ai-runs/models/ai-run'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import type Project from '#app/projects/models/project'
import { CODE_RULE_PROPOSAL_LIMITS } from '#app/requirement-verdicts/constants/requirement-reviews'
import CodeRuleProposal from '#app/requirement-verdicts/models/code-rule-proposal'
import type RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import { readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import type { RuleProposal } from '#app/requirement-verdicts/services/propose-rules-in-review'
import { linkByHand } from '#app/requirement-verdicts/services/requirement-code-links'
import { evidenceUrl } from '#app/requirement-verdicts/services/requirement-verdicts'
import type { CodeRuleProposalOutput } from '#app/requirement-verdicts/validators/code-rule-proposals-output'
import type Requirement from '#app/requirements/models/requirement'
import { createRequirement } from '#app/requirements/services/requirement-writes'
import { assertOwner } from '#app/shared/authorization/assert-owner'
import type User from '#app/users/models/user'

/*
 * The rules found in the code, kept until the owner accepts one (a requirement, then its code
 * links) or deletes it. The only writer of `code_rule_proposals`. Never source code.
 */

/** How many proposals wait in a project. */
export async function ruleProposalCount(projectId: number): Promise<number> {
  const [row] = await db
    .from('code_rule_proposals')
    .where('project_id', projectId)
    .count('* as total')
  return Number(row?.total ?? 0)
}

/**
 * Stores a pass's proposals for the run's project, at the review's commit, up to
 * `CODE_RULE_PROPOSAL_LIMITS.perProject` (counted under the project's row lock); `full` when some
 * could not be stored.
 */
export async function storeRuleProposals(
  run: AiRun,
  review: RequirementReview,
  moduleKey: string,
  proposals: RuleProposal[],
): Promise<{ stored: number; full: boolean }> {
  return db.transaction(async (trx) => {
    await trx.from('projects').where('id', review.projectId).forUpdate().first()
    const [row] = await trx
      .from('code_rule_proposals')
      .where('project_id', review.projectId)
      .count('* as total')
    const room = Math.max(0, CODE_RULE_PROPOSAL_LIMITS.perProject - Number(row?.total ?? 0))
    const kept = proposals.slice(0, room)
    await CodeRuleProposal.createMany(
      kept.map((proposal) => ({
        projectId: review.projectId,
        userId: review.userId,
        aiRunId: run.id,
        moduleKey,
        statement: proposal.statement,
        category: proposal.category,
        priority: proposal.priority,
        evidence: proposal.evidence.map(({ path, fromLine, toLine }) => ({
          path,
          fromLine,
          toLine,
        })),
        codeKeys: proposal.codeKeys,
        commit: review.commit,
        repositoryUrl: review.repositoryUrl,
      })),
      { client: trx },
    )
    return { stored: kept.length, full: kept.length < proposals.length }
  })
}

/** The statements the project's waiting proposals hold, so a pass does not store one twice. */
export async function storedStatements(projectId: number): Promise<string[]> {
  const rows = await CodeRuleProposal.query().where('projectId', projectId).select('statement')
  return rows.map((row) => row.statement)
}

/** The proposal with this id if `user` owns it, else null: callers answer 404 either way. */
export async function findOwnedRuleProposal(
  id: number,
  user: User,
): Promise<CodeRuleProposal | null> {
  const proposal = await CodeRuleProposal.find(id)
  return proposal && assertOwner(proposal, user) ? proposal : null
}

export function projectRuleProposals(projectId: number): Promise<CodeRuleProposal[]> {
  return CodeRuleProposal.query()
    .where('projectId', projectId)
    .orderBy('moduleKey', 'asc')
    .orderBy('id', 'asc')
}

export async function deleteProjectRuleProposals(projectId: number): Promise<void> {
  await CodeRuleProposal.query().where('projectId', projectId).delete()
}

/**
 * Makes the proposal a requirement of `project` and deletes it, in one transaction that locks
 * the project's row, then the proposal's (`not_found` when another accept or a deletion took it
 * meanwhile; `full` at the requirements limit, the proposal kept); then links each of its code
 * keys that is a node of the project's newest ready map. `leftOut` counts the keys absent from it (all of them
 * without a ready map), those the requirement had no room for and those a failure left unlinked.
 */
export async function acceptRuleProposal(
  proposal: CodeRuleProposal,
  project: Project,
): Promise<{ requirement: Requirement; linked: number; leftOut: number } | 'full' | 'not_found'> {
  const requirement = await db.transaction(async (trx) => {
    // The project's row before the proposal's, as every write of both: they would deadlock.
    await trx.from('projects').where('id', project.id).forUpdate().first()
    const locked = await CodeRuleProposal.query({ client: trx })
      .where('id', proposal.id)
      .forUpdate()
      .first()
    if (!locked) return 'not_found'
    const created = await createRequirement(
      project,
      { category: locked.category, priority: locked.priority, statement: locked.statement },
      trx,
    )
    if (created === 'full') return 'full'
    await locked.delete()
    return created
  })
  if (requirement === 'full' || requirement === 'not_found') return requirement
  const keys = [...new Set(proposal.codeKeys)]
  let linked = 0
  try {
    const codeMap = await latestReadyCodeMap(project.id)
    const read = codeMap ? await readLinkableMap(codeMap) : 'no_graph'
    for (const key of keys) {
      if (read === 'no_graph' || !read.nodes.has(key)) continue
      if ((await linkByHand(requirement, key)) !== 'full') linked += 1
    }
  } catch (error) {
    logger.warn(
      { requirementId: requirement.id, error: error instanceof Error ? error.name : 'unknown' },
      'rule proposal links failed',
    )
  }
  return { requirement, linked, leftOut: keys.length - linked }
}

/** The one way a proposal leaves the API: evidence with its GitHub links. */
export function serializeRuleProposal(proposal: CodeRuleProposal): CodeRuleProposalOutput {
  return {
    id: proposal.id,
    aiRunId: proposal.aiRunId,
    moduleKey: proposal.moduleKey,
    statement: proposal.statement,
    category: proposal.category,
    priority: proposal.priority,
    evidence: proposal.evidence.map((item) => ({
      ...item,
      url: evidenceUrl(proposal.repositoryUrl, proposal.commit, item),
    })),
    codeKeys: proposal.codeKeys,
    commit: proposal.commit,
    createdAt: proposal.createdAt.toISO() ?? '',
  }
}
