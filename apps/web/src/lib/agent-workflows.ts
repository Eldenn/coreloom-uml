// Query and mutation hooks for the workflows of an agent configuration (behind the
// `agent-workflows` flag). The ready-made ones come from the API (`GET /workflow-templates`),
// never from the catalog package, so the screen always offers the server's version of them.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { type AgentConfig, agentConfigKeys } from '@/lib/agent-configs'
import { client } from '@/lib/client'
import type { WorkflowGraph } from '@/lib/workflow-graph'

export type AgentWorkflow = AgentConfig['workflows'][number]
export type WorkflowTemplate = Awaited<
  ReturnType<typeof client.api.workflowTemplates.index>
>['templates'][number]

export interface WorkflowFields {
  slug: string
  name: string
  description: string
  graph: WorkflowGraph
}

export function useWorkflowTemplates(enabled: boolean) {
  return useQuery({
    queryKey: ['workflow-templates'],
    queryFn: async () => (await client.api.workflowTemplates.index({})).templates,
    enabled,
  })
}

/** Writes answer with the workflow and the impact: the configuration is read again. */
function useRefreshConfig(configId: number) {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: agentConfigKeys.detail(configId) })
}

/** A workflow drawn by the owner, or a copy of a template, with the roles it names if asked. */
export function useCreateWorkflow(configId: number) {
  const refresh = useRefreshConfig(configId)
  return useMutation({
    mutationFn: (body: WorkflowFields | { template: string; withRoles?: boolean }) =>
      client.api.agentConfigs.workflows.store({ params: { id: configId }, body }),
    onSuccess: refresh,
  })
}

export function useUpdateWorkflow(configId: number) {
  const refresh = useRefreshConfig(configId)
  return useMutation({
    mutationFn: ({ workflowId, ...body }: Partial<WorkflowFields> & { workflowId: number }) =>
      client.api.agentConfigs.workflows.update({ params: { id: configId, workflowId }, body }),
    onSuccess: refresh,
  })
}

export function useDeleteWorkflow(configId: number) {
  const refresh = useRefreshConfig(configId)
  return useMutation({
    mutationFn: (workflowId: number) =>
      client.api.agentConfigs.workflows.destroy({ params: { id: configId, workflowId } }),
    onSuccess: refresh,
  })
}
