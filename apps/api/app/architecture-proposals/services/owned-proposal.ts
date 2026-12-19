import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import Project from '#app/projects/models/project'
import { assertOwner } from '#app/shared/authorization/assert-owner'
import type User from '#app/users/models/user'

/**
 * Every route of the proposals answers 404 unless both `architecture-agents` and
 * `architecture-model` are on for the user.
 */
export async function proposalsEnabled(user: User): Promise<boolean> {
  return (
    (await isFeatureEnabled(FeatureFlagKey.ArchitectureAgents, user)) &&
    (await isFeatureEnabled(FeatureFlagKey.ArchitectureModel, user))
  )
}

/**
 * A query of proposals with what their output reads: their operations, and the repository of a
 * code proposal's map (`codeMapRepositoryUrl`), so that `serializeProposal` reads nothing more.
 */
export function proposalsQuery() {
  return ArchitectureProposal.query()
    .preload('items')
    .preload('codeMap', (codeMap) => codeMap.select('id', 'repositoryUrl'))
}

/** The proposal with this id and its operations, if `user` owns it; null otherwise (404). */
export async function findOwnedProposal(
  id: number,
  user: User,
): Promise<{ proposal: ArchitectureProposal; project: Project } | null> {
  const proposal = await proposalsQuery().where('id', id).first()
  if (!proposal || !assertOwner(proposal, user)) return null
  const project = await Project.find(proposal.projectId)
  if (!project || !assertOwner(project, user)) return null
  return { proposal, project }
}

/** The operation with this id, with its project, if `user` owns its proposal; null otherwise. */
export async function findOwnedItem(
  id: number,
  user: User,
): Promise<{ item: ArchitectureProposalItem; project: Project } | null> {
  const item = await ArchitectureProposalItem.find(id)
  if (!item) return null
  const project = await Project.find(item.projectId)
  if (!project || !assertOwner(project, user)) return null
  return { item, project }
}

/** A proposal and its operations as they are now, for a gesture's answer. */
export function loadProposal(id: number): Promise<ArchitectureProposal> {
  return proposalsQuery().where('id', id).firstOrFail()
}
