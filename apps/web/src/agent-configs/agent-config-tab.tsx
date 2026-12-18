// One configuration, on its own page or in its project's "Agent conventions" tab: the catalog of
// ready-made rules (`?step=rules`, with `pack` and `group`), a generation (`?generation=<id>`), a
// workflow in its editor (`?workflow=<id>`) or the summary, one section at a time (`?section=`).
import { AgentConfigGeneration } from '@/agent-configs/agent-config-generation'
import { AgentConfigLibrary } from '@/agent-configs/agent-config-library'
import { AgentConfigSummary } from '@/agent-configs/agent-config-summary'
import { AgentConfigWorkflowEditor } from '@/agent-configs/agent-config-workflow-editor'
import { type AgentConfigSection } from '@/agent-configs/catalog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useAgentConfig, useRulePacks } from '@/lib/agent-configs'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'

export interface AgentConfigView {
  step?: 'rules'
  /** In the catalog: the pack shown, all of them without it. */
  pack?: string
  /** In the catalog: the slot of the group to land on. */
  group?: string
  generation?: number
  /** The workflow open in its editor. */
  workflow?: number
  /** In the summary: the section shown. */
  section?: AgentConfigSection
  /** A convention test to show in the summary. */
  run?: number
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const t = useT()
  return (
    <Alert variant="destructive">
      <AlertTitle>{t.agents.loadFailed}</AlertTitle>
      <AlertDescription>
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t.agents.retry}
        </Button>
      </AlertDescription>
    </Alert>
  )
}

export function AgentConfigTab({
  configId,
  projectId,
  view,
  onViewChange,
  onDeleted,
}: {
  configId: number
  /** On a project's page: whose files the state and the main action are about. */
  projectId?: number
  view: AgentConfigView
  onViewChange: (view: AgentConfigView) => void
  onDeleted: () => void
}) {
  const config = useAgentConfig(configId)
  const packs = useRulePacks()
  const workflows = useFeature('agent-workflows')

  if (config.isPending) return <Skeleton className="h-64 w-full" />
  // With data, a failed refetch keeps the screen: an editor open on it would lose its changes.
  if (config.isLoadingError) return <LoadFailed onRetry={() => void config.refetch()} />
  if (view.generation !== undefined)
    return (
      <AgentConfigGeneration
        configId={configId}
        generationId={view.generation}
        onBack={() => {
          onViewChange({})
        }}
        onSelect={(generation) => {
          onViewChange({ generation })
        }}
      />
    )
  if (workflows && view.workflow !== undefined)
    return (
      <AgentConfigWorkflowEditor
        configId={configId}
        config={config.data.config}
        workflowId={view.workflow}
        onOpen={(workflow) => {
          onViewChange({ workflow })
        }}
        onBack={() => {
          onViewChange({ section: 'workflows' })
        }}
      />
    )
  if (packs.isError) return <LoadFailed onRetry={() => void packs.refetch()} />
  if (!packs.data) return <Skeleton className="h-64 w-full" />
  if (view.step === 'rules')
    return (
      <AgentConfigLibrary
        configId={configId}
        config={config.data.config}
        packs={packs.data}
        view={{ pack: view.pack, group: view.group }}
        onViewChange={(library) => {
          onViewChange({ step: 'rules', ...library })
        }}
        onBack={() => {
          onViewChange({})
        }}
      />
    )
  return (
    <AgentConfigSummary
      configId={configId}
      config={config.data.config}
      impacts={config.data.impacts}
      projectId={projectId}
      packs={packs.data}
      section={view.section}
      onSectionChange={(section) => {
        onViewChange({ section })
      }}
      run={view.run}
      onBrowse={(group) => {
        onViewChange({ step: 'rules', group })
      }}
      onShowGeneration={(generation) => {
        onViewChange({ generation })
      }}
      onOpenWorkflow={(workflow) => {
        onViewChange({ workflow })
      }}
      onDeleted={onDeleted}
    />
  )
}
