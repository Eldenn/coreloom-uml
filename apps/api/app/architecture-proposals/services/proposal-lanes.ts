import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { ProposalOrigin } from '#app/architecture-proposals/constants/proposal'
import type ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import { parseGithubRepository } from '#app/code-maps/services/github-repository'

/**
 * The lane of the architecture drift: a repository and a branch of a project's code maps. One
 * code proposal waits per project and lane (O3), the next drift of a lane is computed from its
 * base, and nothing of one lane supersedes or bases another (two repositories may share `main`).
 * A null repository or branch is a value of its own, compared as such.
 */
export type CodeLane = { repositoryUrl: string | null; branch: string | null }

/**
 * The repository of a lane, as stored and compared: a GitHub address in its canonical form,
 * lower-cased (`https://github.com/Acme/Shop.git` and `github.com/acme/shop` are one lane: GitHub
 * reads owners and names without case); anything else as it is.
 */
export function laneRepository(url: string | null): string | null {
  if (url === null) return null
  return parseGithubRepository(url)?.url.toLowerCase() ?? url
}

/** The lane of a code map: its repository (`laneRepository`) and branch. */
export function laneOf(codeMap: { repositoryUrl: string | null; branch: string | null }): CodeLane {
  return { repositoryUrl: laneRepository(codeMap.repositoryUrl), branch: codeMap.branch }
}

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
