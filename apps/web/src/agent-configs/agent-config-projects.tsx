// The projects that follow a configuration, where the files of each stand, and adding or removing
// one. Removing one deletes nothing: the conventions and the files already written stay.
import { Link } from '@tanstack/react-router'
import { FileTextIcon, FolderIcon } from 'lucide-react'
import * as React from 'react'
import { z } from 'zod'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useAppForm } from '@/components/ui/form'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from '@/components/ui/item'
import { toast } from '@/components/ui/sonner'
import { type AgentImpact, useSetProjectAgentConfig } from '@/lib/agent-configs'
import { getErrorMessage } from '@/lib/client'
import { useT } from '@/lib/locale'
import { useProjects } from '@/lib/projects'

export function AgentConfigProjects({
  configId,
  impacts,
  onShowGeneration,
}: {
  configId: number
  impacts: AgentImpact[]
  onShowGeneration: (id: number) => void
}) {
  const t = useT()
  const followed = impacts.flatMap(({ project, ...state }) =>
    project ? [{ ...state, project }] : [],
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle id="agent-config-projects">{t.agents.sections.projects}</CardTitle>
        <CardDescription>{t.agents.projectsHint}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {followed.length > 0 && (
          <ItemGroup aria-labelledby="agent-config-projects" className="gap-2">
            {followed.map(({ project, impact, latestGeneration }) => (
              <Item key={project.id} variant="outline">
                <ItemMedia variant="icon">
                  <FolderIcon />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>
                    <Link
                      to="/projects/$projectId"
                      params={{ projectId: project.id }}
                      search={{ tab: 'agents' }}
                      className="underline-offset-4 hover:underline"
                    >
                      {project.name}
                    </Link>
                    <StandingBadge impact={impact} />
                  </ItemTitle>
                </ItemContent>
                <ItemActions>
                  {latestGeneration && (
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={t.agents.viewLatestOf(project.name)}
                      onClick={() => {
                        onShowGeneration(latestGeneration.id)
                      }}
                    >
                      <FileTextIcon /> {t.agents.viewLatest}
                    </Button>
                  )}
                  <LeaveConventionsButton project={project} label={t.agents.remove} />
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
        <AddProject configId={configId} />
      </CardContent>
    </Card>
  )
}

/** Where a project's files stand, in words. */
function StandingBadge({ impact }: { impact: AgentImpact['impact'] }) {
  const t = useT()
  if (!impact) return <Badge variant="secondary">{t.agents.neverGeneratedShort}</Badge>
  return impact.stale ? (
    <Badge variant="warning">{t.agents.stale}</Badge>
  ) : (
    <Badge variant="success">{t.agents.upToDateShort}</Badge>
  )
}

/** A project without conventions follows these. One that has some changes them from its own page. */
function AddProject({ configId }: { configId: number }) {
  const t = useT()
  const projects = useProjects()
  const follow = useSetProjectAgentConfig()
  const free = (projects.data?.data ?? []).filter((project) => project.agentConfigCount === 0)
  const form = useAppForm({
    defaultValues: { projectId: '' },
    validators: {
      onSubmit: z.object({ projectId: z.string().min(1, t.agents.projectRequired) }),
    },
    onSubmit: async ({ value }) => {
      try {
        await follow.mutateAsync({ projectId: Number(value.projectId), agentConfigId: configId })
        form.reset()
        toast.success(t.agents.projectAdded)
      } catch (error) {
        toast.error(getErrorMessage(error, t.agents.failed))
      }
    },
  })
  if (!projects.data) return null
  if (free.length === 0)
    return <p className="m-0 text-sm text-muted-foreground">{t.agents.noFreeProject}</p>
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
        <form.AppField name="projectId">
          {(field) => (
            <field.SelectField
              label={t.agents.addProject}
              description={t.agents.sharedHint}
              options={free.map((project) => ({ value: String(project.id), label: project.name }))}
            />
          )}
        </form.AppField>
        <div className="flex justify-end">
          <form.SubmitButton>{t.agents.addProjectSubmit}</form.SubmitButton>
        </div>
      </form.AppForm>
    </form>
  )
}

/** A project stops following its conventions, after a confirmation that says what that cuts. */
export function LeaveConventionsButton({
  project,
  label,
}: {
  project: { id: number; name: string }
  label: string
}) {
  const t = useT()
  const follow = useSetProjectAgentConfig()
  const [confirming, setConfirming] = React.useState(false)
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setConfirming(true)
        }}
      >
        {label}
      </Button>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.agents.leaveTitle(project.name)}</AlertDialogTitle>
            <AlertDialogDescription>{t.agents.leaveText}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.agents.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={async () => {
                try {
                  await follow.mutateAsync({ projectId: project.id, agentConfigId: null })
                  toast.success(t.agents.left)
                } catch (error) {
                  toast.error(getErrorMessage(error, t.agents.failed))
                }
              }}
            >
              {t.agents.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
