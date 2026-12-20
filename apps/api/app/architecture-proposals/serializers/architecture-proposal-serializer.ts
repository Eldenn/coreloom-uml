import { ProposalOrigin } from '#app/architecture-proposals/constants/proposal'
import type ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import type ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import { itemCounts } from '#app/architecture-proposals/services/proposal-state'
import type {
  ProposalItemOutput,
  ProposalOutput,
} from '#app/architecture-proposals/validators/architecture-proposals-output'
import { parseGithubRepository } from '#app/code-maps/services/github-repository'

/**
 * The repository of a code proposal's map (preloaded by `proposalsQuery`), only as the canonical
 * `https://github.com/<owner>/<name>` address; null for an agent's proposal, a deleted map, or a
 * map of another host or with no repository. It is what the map's source declared (a CLI or an
 * upload names its own repository), so it is limited to that form, never trusted further.
 */
function codeMapRepositoryUrl(proposal: ArchitectureProposal): string | null {
  if (proposal.origin !== ProposalOrigin.Code) return null
  const url = proposal.codeMap?.repositoryUrl
  if (!url) return null
  const repository = parseGithubRepository(url)
  return repository?.url === url ? url : null
}

export function serializeProposalItem(item: ArchitectureProposalItem): ProposalItemOutput {
  return {
    id: item.id,
    proposalId: item.architectureProposalId,
    position: item.position,
    op: item.op,
    change: item.change,
    status: item.status,
    failure: item.failure,
    problems: item.problems,
    dependsOn: item.dependsOn,
    elementId: item.elementId,
    relationId: item.relationId,
    diagramId: item.diagramId,
    base: item.base,
    before: item.before,
    blocksResend: item.blocksResend,
    decidedAt: item.decidedAt?.toISO() ?? null,
  }
}

/** A proposal with its operations (`items` preloaded or given), in the order sent. */
export function serializeProposal(
  proposal: ArchitectureProposal,
  items: readonly ArchitectureProposalItem[] = proposal.items,
): ProposalOutput {
  const ordered = [...items].sort((a, b) => a.position - b.position)
  return {
    id: proposal.id,
    projectId: proposal.projectId,
    origin: proposal.origin,
    status: proposal.status,
    summary: proposal.summary,
    agentLabel: proposal.agentLabel,
    tokenActive: proposal.apiTokenId !== null,
    codeMapId: proposal.codeMapId,
    codeMapRepositoryUrl: codeMapRepositoryUrl(proposal),
    baseCodeMapId: proposal.baseCodeMapId,
    branch: proposal.branch,
    commitSha: proposal.commitSha,
    modelRevision: proposal.modelRevision,
    counts: itemCounts(ordered),
    items: ordered.map(serializeProposalItem),
    createdAt: proposal.createdAt.toISO() ?? '',
    settledAt: proposal.settledAt?.toISO() ?? null,
  }
}
