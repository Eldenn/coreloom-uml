// Query and mutation hooks for the workflows of an agent configuration (behind the
// `agent-workflows` flag). The ready-made ones come from the API (`GET /workflow-templates`),
// never from the catalog package, so the screen always offers the server's version of them.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { type AgentConfig, agentConfigKeys } from '@/lib/agent-configs'
import { client } from '@/lib/client'
import type { WorkflowGraph } from '@/lib/workflow-graph'

export type AgentWorkflow = AgentConfig['workflows'][number]
type Templates = Awaited<ReturnType<typeof client.api.workflowTemplates.index>>
/** A ready-made workflow of the catalog, and a template the account keeps. */
export type ReadyTemplate = Templates['templates'][number]
export type OwnTemplate = Templates['own'][number]

export interface WorkflowFields {
  slug: string
  name: string
  description: string
  graph: WorkflowGraph
}

/** A ready-made template by its slug or the owner's by its id, with the roles it names if asked. */
export type WorkflowStart = ({ template: string } | { templateId: number }) & {
  withRoles?: boolean
}

const TEMPLATES_KEY = ['workflow-templates']

/** The ready-made templates and the account's own, newest first. */
export function useWorkflowTemplates(enabled: boolean) {
  return useQuery({
    queryKey: TEMPLATES_KEY,
    queryFn: () => client.api.workflowTemplates.index({}),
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
    mutationFn: (body: WorkflowFields | WorkflowStart) =>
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

export type TemplateFields = Omit<WorkflowFields, 'slug'>

function useRefreshTemplates() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY })
}

/** A template copied from a workflow, a ready-made one or another, or drawn from nothing. */
export function useCreateTemplate() {
  const refresh = useRefreshTemplates()
  return useMutation({
    mutationFn: (
      body: TemplateFields | { workflowId: number } | { builtin: string } | { templateId: number },
    ) => client.api.workflowTemplates.store({ body }),
    onSuccess: refresh,
  })
}

export function useUpdateTemplate() {
  const refresh = useRefreshTemplates()
  return useMutation({
    mutationFn: ({ id, ...body }: Partial<TemplateFields> & { id: number }) =>
      client.api.workflowTemplates.update({ params: { id }, body }),
    onSuccess: refresh,
  })
}

export function useDeleteTemplate() {
  const refresh = useRefreshTemplates()
  return useMutation({
    mutationFn: (id: number) => client.api.workflowTemplates.destroy({ params: { id } }),
    onSuccess: refresh,
  })
}
