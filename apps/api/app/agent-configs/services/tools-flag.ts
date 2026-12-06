import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import type User from '#app/users/models/user'

export const AGENT_TOOLS_NOT_FOUND = { error: { message: 'Not found' } } as const

/** Every tool route, the CLI's read of the values included, answers 404 while this is false. */
export function agentToolsEnabled(user: User): Promise<boolean> {
  return isFeatureEnabled(FeatureFlagKey.AgentTools, user)
}
