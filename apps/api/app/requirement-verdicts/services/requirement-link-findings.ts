import Project from '#app/projects/models/project'
import { RequirementLinkState } from '#app/requirement-verdicts/constants/requirement-code-links'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import { requirementVerdictsEnabled } from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import { RequirementCategory, RequirementPriority } from '#app/requirements/constants/requirement'
import Requirement from '#app/requirements/models/requirement'
import User from '#app/users/models/user'

/*
 * What the requirement links say against the records, as findings of the design review (answered
 * by `GET /projects/:id/design-review` and the assistant's `read_design_review` alike), while
 * `requirement-verdicts` (with `design-records` and `code-maps`) is on for the project's owner.
 * Read on each review, never stored, without any model. Their kinds are their own, combined with
 * the others only where the review is answered.
 */

export const RequirementLinkFindingKind = {
  /**
   * A functional requirement that must hold, which no confirmed link ties to a node of the
   * project's code (an orphaned link does not count: its node is in no newer map).
   */
  UnlinkedRequirement: 'unlinked_requirement',
} as const
export type RequirementLinkFindingKind =
  (typeof RequirementLinkFindingKind)[keyof typeof RequirementLinkFindingKind]

/** A finding about a requirement, in the shape of the records' findings. */
export type RequirementLinkFinding = {
  kind: RequirementLinkFindingKind
  requirementId: number
  decisionId: null
  subject: string
}

/**
 * The `must` `functional` requirements of the project with no confirmed, non-orphaned link,
 * oldest first; empty while the flags are off for the project's owner (`owner`, when the caller
 * has it, saves reading it again).
 */
export async function requirementLinkFindings(
  projectId: number,
  owner?: User,
): Promise<RequirementLinkFinding[]> {
  let user = owner ?? null
  if (!user) {
    const project = await Project.find(projectId)
    user = project ? await User.find(project.userId) : null
  }
  if (!user || !(await requirementVerdictsEnabled(user))) return []
  const linked = RequirementCodeLink.query()
    .where('projectId', projectId)
    .where('state', RequirementLinkState.Confirmed)
    .whereNull('orphanedAt')
    .select('requirementId')
  const unlinked = await Requirement.query()
    .where('projectId', projectId)
    .where('priority', RequirementPriority.Must)
    .where('category', RequirementCategory.Functional)
    .whereNotIn('id', linked)
    .orderBy('id', 'asc')
  return unlinked.map((requirement) => ({
    kind: RequirementLinkFindingKind.UnlinkedRequirement,
    requirementId: requirement.id,
    decisionId: null,
    subject: requirement.statement,
  }))
}
