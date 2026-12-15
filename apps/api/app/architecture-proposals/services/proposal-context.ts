import type { AgentContextProject } from '@coreloom-uml/catalog'
import { proposalsEnabled } from '#app/architecture-proposals/services/owned-proposal'
import type User from '#app/users/models/user'

/**
 * Whether a project's generated AGENTS.md may tell coding agents to propose changes to its
 * architecture model: only while `architecture-agents` and `architecture-model` are on for the
 * owner (`proposalsEnabled`). The catalog reads no flag, so this is an input key; it is left out
 * otherwise, so the inputs every other configuration stores stay what they were. The catalog
 * renders the rule only when the built-in Coreloom UML tool is attached too.
 */
export async function agentContextProposals(
  owner: User,
): Promise<Pick<AgentContextProject, 'architectureAgents'>> {
  return (await proposalsEnabled(owner)) ? { architectureAgents: true } : {}
}
