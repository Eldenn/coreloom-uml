import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { agentToolsEnabled } from '#app/agent-configs/services/tools-flag'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import type User from '#app/users/models/user'

export const AGENT_GITHUB_NOT_FOUND = { error: { message: 'Not found' } } as const

/**
 * Every route that lets agents act on GitHub answers 404 while this is false for the user. Seeing
 * and ending a stored connection stay possible.
 */
export async function agentGithubEnabled(user: User): Promise<boolean> {
  return (await isFeatureEnabled(FeatureFlagKey.AgentGithub, user)) && agentToolsEnabled(user)
}
