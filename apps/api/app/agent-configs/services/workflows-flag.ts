import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import type User from '#app/users/models/user'

export const AGENT_WORKFLOWS_NOT_FOUND = { error: { message: 'Not found' } } as const

/** Every workflow route answers 404 while this is false for the user. */
export function agentWorkflowsEnabled(user: User): Promise<boolean> {
  return isFeatureEnabled(FeatureFlagKey.AgentWorkflows, user)
}
