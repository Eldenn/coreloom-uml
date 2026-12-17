import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { agentRolesEnabled } from '#app/agent-configs/services/roles-flag'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import type User from '#app/users/models/user'

export const AGENT_TEAMS_NOT_FOUND = { error: { message: 'Not found' } } as const

/** Every team route answers 404 while this is false for the user. A team is made of roles. */
export async function agentTeamsEnabled(user: User): Promise<boolean> {
  return (
    (await isFeatureEnabled(FeatureFlagKey.AgentTeams, user)) && (await agentRolesEnabled(user))
  )
}
