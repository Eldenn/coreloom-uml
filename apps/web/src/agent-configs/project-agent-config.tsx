// A project's "Agent conventions" tab: without any, pick conventions that already exist or create
// some; with some, who shares them, changing or removing them, then the conventions themselves.
import { Link } from '@tanstack/react-router'
import * as React from 'react'
import { z } from 'zod'

import { LeaveConventionsButton } from '@/agent-configs/agent-config-projects'
import { AgentConfigSetup } from '@/agent-configs/agent-config-setup'
import { AgentConfigTab, type AgentConfigView } from '@/agent-configs/agent-config-tab'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useAppForm } from '@/components/ui/form'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { pickable } from '@/lib/agent-config-projects'
import {
  type AgentConfigSummary,
  useAgentConfigs,
  useSetProjectAgentConfig,
} from '@/lib/agent-configs'
import { getErrorMessage } from '@/lib/client'
import { useT } from '@/lib/locale'
import type { Project } from '@/lib/projects'

export function ProjectAgentConfig({
  project,
  view,
  onViewChange,
}: {
  project: Project
  view: AgentConfigView
  onViewChange: (view: AgentConfigView) => void
}) {
  const t = useT()
  const own = useAgentConfigs({ projectId: project.id })
  const all = useAgentConfigs({})
  const failed = [own, all].find((query) => query.isLoadingError)
  if (failed)
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.agents.loadFailed}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => void failed.refetch()}>
            {t.agents.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  if (!own.data || !all.data) return <Skeleton className="h-64 w-full" />

  const showSummary = () => {
    onViewChange({})
  }
  const config = own.data.data.at(0)
  const others = pickable(all.data.data, config?.id ?? null)
  if (config)
    return (
      <div className="flex flex-col gap-6">
        {/* Over the summary only: a catalog, a file or a workflow has the whole tab. */}
        {view.step === undefined &&
          view.generation === undefined &&
          view.workflow === undefined && (
            <Followed config={config} project={project} others={others} />
          )}
        <AgentConfigTab
          key={config.id}
          configId={config.id}
          projectId={project.id}
          view={view}
          onViewChange={onViewChange}
          onDeleted={showSummary}
        />
      </div>
    )

  const setup = (
    <AgentConfigSetup projectId={project.id} defaultName={project.name} onCreated={showSummary} />
  )
  if (others.length === 0) return setup
  return (
    <Tabs defaultValue="existing">
      <TabsList>
        <TabsTrigger value="existing">{t.agents.useExisting}</TabsTrigger>
        <TabsTrigger value="new">{t.agents.createNew}</TabsTrigger>
      </TabsList>
      <TabsContent value="existing">
        <Card>
          <CardHeader>
            <CardTitle>{t.agents.useExisting}</CardTitle>
            <CardDescription>{t.agents.useExistingHint}</CardDescription>
          </CardHeader>
          <CardContent>
            <PickConventions projectId={project.id} configs={others} onPicked={showSummary} />
          </CardContent>
        </Card>
      </TabsContent>
      <TabsContent value="new">{setup}</TabsContent>
    </Tabs>
  )
}

/** Which conventions the project follows and with whom, above them: a change reaches them all. */
function Followed({
  config,
  project,
  others,
}: {
  config: AgentConfigSummary
  project: Project
  others: AgentConfigSummary[]
}) {
  const t = useT()
  const [changing, setChanging] = React.useState(false)
  const shared = config.projects.filter(({ id }) => id !== project.id).map(({ name }) => name)
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-0.5 text-sm">
        <p className="m-0 break-words text-foreground">
          <Link
            to="/agent-configs/$id"
            params={{ id: config.id }}
            className="font-medium underline-offset-4 hover:underline"
          >
            {config.name}
          </Link>
          {shared.length > 0 && ` · ${t.agents.sharedWith(shared.join(', '))}`}
        </p>
        {shared.length > 0 && (
          <p className="m-0 text-muted-foreground">
            {t.agents.changesApplyTo(config.projects.length)}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {others.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setChanging(true)
            }}
          >
            {t.agents.change}
          </Button>
        )}
        <LeaveConventionsButton project={project} label={t.agents.leave} />
      </div>
      <Dialog open={changing} onOpenChange={setChanging}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.agents.changeTitle}</DialogTitle>
            <DialogDescription>{t.agents.changeText(config.name)}</DialogDescription>
          </DialogHeader>
          <PickConventions
            projectId={project.id}
            configs={others}
            onPicked={() => {
              setChanging(false)
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Picks conventions that already exist, saying who they would be shared with. */
function PickConventions({
  projectId,
  configs,
  onPicked,
}: {
  projectId: number
  configs: AgentConfigSummary[]
  onPicked: () => void
}) {
  const t = useT()
  const follow = useSetProjectAgentConfig()
  const names = (config: AgentConfigSummary | undefined) =>
    config?.projects.map(({ name }) => name).join(', ') ?? ''
  const form = useAppForm({
    defaultValues: { agentConfigId: '' },
    validators: {
      onSubmit: z.object({ agentConfigId: z.string().min(1, t.agents.conventionsRequired) }),
    },
    onSubmit: async ({ value }) => {
      try {
        await follow.mutateAsync({ projectId, agentConfigId: Number(value.agentConfigId) })
        toast.success(t.agents.followed)
        onPicked()
      } catch (error) {
        toast.error(getErrorMessage(error, t.agents.failed))
      }
    },
  })
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.AppForm>
        <form.AppField name="agentConfigId">
          {(field) => {
            const users = names(configs.find(({ id }) => String(id) === field.state.value))
            return (
              <field.SelectField
                label={t.agents.conventionsLabel}
                description={users ? t.agents.sharedWarning(users) : undefined}
                options={configs.map((config) => ({
                  value: String(config.id),
                  label: names(config)
                    ? `${config.name} · ${t.agents.usedBy(names(config))}`
                    : config.name,
                }))}
              />
            )
          }}
        </form.AppField>
        <div className="flex justify-end">
          <form.SubmitButton>{t.agents.use}</form.SubmitButton>
        </div>
      </form.AppForm>
    </form>
  )
}
