// Mutation hooks for the teams of an agent configuration and the role its main session takes
// (behind the `agent-teams` flag, on top of `agent-roles`).
import { useMutation, useQueryClient } from '@tanstack/react-query'

import { type AgentConfig, agentConfigKeys } from '@/lib/agent-configs'
import { client } from '@/lib/client'

export type AgentTeam = AgentConfig['teams'][number]
export type TeamFields = Pick<AgentTeam, 'name' | 'purpose' | 'mode' | 'members'> & { lead: string }

/** Writes answer with the team and the impact: the configuration is read again. */
function useRefreshConfig(configId: number) {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: agentConfigKeys.detail(configId) })
}

/** A new team, or the new fields of one; its agents leave the team they were in. */
export function useSaveTeam(configId: number) {
  const refresh = useRefreshConfig(configId)
  return useMutation({
    mutationFn: ({ teamId, ...body }: TeamFields & { teamId?: number }) =>
      teamId === undefined
        ? client.api.agentConfigs.teams.store({ params: { id: configId }, body })
        : client.api.agentConfigs.teams.update({ params: { id: configId, teamId }, body }),
    onSuccess: refresh,
  })
}

/** Its agents stay in the configuration. */
export function useDeleteTeam(configId: number) {
  const refresh = useRefreshConfig(configId)
  return useMutation({
    mutationFn: (teamId: number) =>
      client.api.agentConfigs.teams.destroy({ params: { id: configId, teamId } }),
    onSuccess: refresh,
  })
}

/** The role the main session takes, by its slug, or none. */
export function useSetHead(configId: number) {
  const refresh = useRefreshConfig(configId)
  return useMutation({
    mutationFn: (head: string | null) =>
      client.api.agentConfigs.head.update({ params: { id: configId }, body: { role: head } }),
    onSuccess: refresh,
  })
}
