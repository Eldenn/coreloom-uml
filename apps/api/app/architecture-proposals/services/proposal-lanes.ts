import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { ProposalOrigin } from '#app/architecture-proposals/constants/proposal'
import type ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'

/**
 * The lane of the architecture drift: a repository and a branch of a project's code maps. One
 * code proposal waits per project and lane (O3), the next drift of a lane is computed from its
 * base, and nothing of one lane supersedes or bases another (two repositories may share `main`).
 * A null repository or branch is a value of its own, compared as such.
 */
export type CodeLane = { repositoryUrl: string | null; branch: string | null }

/** Narrows `query` to the code proposals of `lane`. */
export function whereCodeLane(
  query: ModelQueryBuilderContract<typeof ArchitectureProposal>,
  lane: CodeLane,
): ModelQueryBuilderContract<typeof ArchitectureProposal> {
  query.where('origin', ProposalOrigin.Code)
  if (lane.branch === null) query.whereNull('branch')
  else query.where('branch', lane.branch)
  if (lane.repositoryUrl === null) query.whereNull('repositoryUrl')
  else query.where('repositoryUrl', lane.repositoryUrl)
  return query
}
