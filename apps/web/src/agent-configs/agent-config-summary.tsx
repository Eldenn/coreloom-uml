// A configuration: where its files stand (impact) with "Generate" as the main action, then one
// section at a time (`?section=`): the rules, roles, teams, workflows, tools and skills it holds, its
// tests, the projects that follow it, and its settings (the project notes, the coding tools, deleting it).
import { FileTextIcon, SparklesIcon } from 'lucide-react'
import * as React from 'react'
import { z } from 'zod'

import { AgentConfigEvals } from '@/agent-configs/agent-config-evals'
import { AgentConfigProjects } from '@/agent-configs/agent-config-projects'
import { AgentConfigRoles } from '@/agent-configs/agent-config-roles'
import { AgentConfigRules } from '@/agent-configs/agent-config-rules'
import { AgentConfigSkills } from '@/agent-configs/agent-config-skills'
import { AgentConfigTeams } from '@/agent-configs/agent-config-teams'
import { AgentConfigTools } from '@/agent-configs/agent-config-tools'
import { AgentConfigWorkflows } from '@/agent-configs/agent-config-workflows'
import { type AgentConfigSection, isNotFound, useTargetOptions } from '@/agent-configs/catalog'
import { SettingsLayout } from '@/components/settings-layout'
import { DangerZone, SettingsSection } from '@/components/settings-section'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
import { Button } from '@/components/ui/button'
import { useAppForm } from '@/components/ui/form'
import { toast } from '@/components/ui/sonner'
import { impactFor, toGenerate } from '@/lib/agent-config-projects'
import {
  type AgentConfig,
  type AgentConfigSummary as AgentConfigListed,
  type AgentImpact,
  NOTES_MAX_LENGTH,
  type RulePack,
  TARGETS,
  useDeleteAgentConfig,
  useGenerate,
  useUpdateAgentConfig,
} from '@/lib/agent-configs'
import { getErrorMessage } from '@/lib/client'
import { useEvalRuns } from '@/lib/convention-evals'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'

export function AgentConfigSummary({
  configId,
  config,
  impacts,
  projectId,
  packs,
  section,
  onSectionChange,
  run,
  onBrowse,
  onShowGeneration,
  onOpenWorkflow,
  onDeleted,
}: {
  configId: number
  config: AgentConfig
  impacts: AgentImpact[]
  /** The project whose page shows them; none on their own page. */
  projectId?: number
  packs: RulePack[]
  /** The section shown: the tests for a test to show, else the rules. */
  section?: AgentConfigSection
  onSectionChange: (section: AgentConfigSection) => void
  /** A convention test to show at once. */
  run?: number
  /** Opens the catalog of ready-made rules, on one group when its slot is given. */
  onBrowse: (slot?: string) => void
  onShowGeneration: (id: number) => void
  onOpenWorkflow: (id: number) => void
  onDeleted: () => void
}) {
  const t = useT()
  const roles = useFeature('agent-roles')
  const teams = useFeature('agent-teams') && roles
  const workflows = useFeature('agent-workflows')
  const tools = useFeature('agent-tools')
  // The server cannot run tests (no sandbox service): no section for them.
  const runs = useEvalRuns(configId, 1)
  const testable = !(runs.isError && isNotFound(runs.error))

  const shown: Partial<Record<AgentConfigSection, boolean>> = {
    roles,
    teams,
    workflows,
    tools,
    tests: testable,
  }

  const all: { id: AgentConfigSection; label: string; count?: number }[] = [
    {
      id: 'rules',
      label: t.agents.rulesTitle,
      count: config.readyRules.length + config.rules.length,
    },
    { id: 'roles', label: t.roles.title, count: config.roles.length },
    { id: 'teams', label: t.teams.title, count: config.teams.length },
    { id: 'workflows', label: t.workflows.title, count: config.workflows.length },
    { id: 'tools', label: t.tools.title, count: config.tools.length },
    { id: 'skills', label: t.agents.sections.skills, count: config.skills.length },
    { id: 'tests', label: t.agents.sections.tests },
    { id: 'projects', label: t.agents.sections.projects, count: config.projects.length },
    { id: 'settings', label: t.agents.sections.settings },
  ]
  const sections = all.filter(({ id }) => shown[id] !== false)
  const wanted = section ?? (run === undefined ? 'rules' : 'tests')
  const active = sections.some(({ id }) => id === wanted) ? wanted : 'rules'

  return (
    <div className="flex flex-col gap-6">
      <GenerateBar
        configId={configId}
        impacts={impacts}
        projectId={projectId}
        onShowGeneration={onShowGeneration}
      />
      <SettingsLayout
        title={null}
        nav={sections}
        active={active}
        onNavigate={(next) => {
          onSectionChange(next as AgentConfigSection)
        }}
      >
        {active === 'rules' && (
          <AgentConfigRules configId={configId} config={config} packs={packs} onBrowse={onBrowse} />
        )}
        {active === 'roles' && <AgentConfigRoles configId={configId} config={config} />}
        {active === 'teams' && (
          <AgentConfigTeams
            configId={configId}
            config={config}
            onShowAgents={() => {
              onSectionChange('roles')
            }}
          />
        )}
        {active === 'workflows' && (
          <AgentConfigWorkflows configId={configId} config={config} onOpen={onOpenWorkflow} />
        )}
        {active === 'tools' && <AgentConfigTools configId={configId} config={config} />}
        {active === 'skills' && <AgentConfigSkills configId={configId} config={config} />}
        {active === 'tests' && (
          <AgentConfigEvals configId={configId} name={config.name} packs={packs} run={run} />
        )}
        {active === 'projects' && (
          <AgentConfigProjects
            configId={configId}
            impacts={impacts}
            onShowGeneration={onShowGeneration}
          />
        )}
        {active === 'settings' && (
          <>
            <NotesCard configId={configId} config={config} />
            <TargetsCard configId={configId} config={config} />
            <DeleteConfig configId={configId} config={config} onDeleted={onDeleted} />
          </>
        )}
      </SettingsLayout>
    </div>
  )
}

/** What the impact says, as one sentence: the changed groups of rules and the files they touch. */
function useImpactText() {
  const t = useT()
  return (impact: NonNullable<AgentImpact['impact']>) => {
    const files = impact.files
      .map((file) => {
        switch (file.change) {
          case 'added':
            return t.agents.fileChange.added(file.path)
          case 'removed':
            return t.agents.fileChange.removed(file.path)
          default:
            return t.agents.fileChange.modified(file.path, file.sections.join(', '))
        }
      })
      .join(' ; ')
    return files
      ? t.agents.staleText(impact.changedSlots.length, files)
      : t.agents.staleOnlyRevision
  }
}

/** What the button renders: several projects' files, another project's alone, or these. */
function useGenerateLabel(impacts: AgentImpact[], shown: AgentImpact | undefined) {
  const t = useT()
  const made = toGenerate(impacts)
  if (made.length > 1) return t.agents.generateProjects(made.length)
  const other = made.find((item) => item !== shown)?.project
  if (other) return t.agents.generateFor(other.name)
  return shown?.latestGeneration ? t.agents.regenerate : t.agents.generate
}

/** Where the files of all the projects stand, on the conventions' own page. */
function ProjectsStanding({
  impacts,
  action,
}: {
  impacts: AgentImpact[]
  action: React.ReactNode
}) {
  const t = useT()
  const waiting = impacts.filter(({ impact }) => impact === null || impact.stale)
  return (
    <Alert variant={waiting.length > 0 ? 'warning' : 'success'}>
      <AlertTitle>
        {waiting.length > 0
          ? t.agents.projectsWaiting(waiting.length, impacts.length)
          : t.agents.projectsUpToDate(impacts.length)}
      </AlertTitle>
      <AlertDescription>
        {waiting.flatMap(({ project }) => project?.name ?? []).join(', ') || t.agents.intro}
      </AlertDescription>
      <div className="col-start-2 mt-2 flex flex-wrap gap-2">{action}</div>
    </Alert>
  )
}

function GenerateBar({
  configId,
  impacts,
  projectId,
  onShowGeneration,
}: {
  configId: number
  impacts: AgentImpact[]
  projectId?: number
  onShowGeneration: (id: number) => void
}) {
  const t = useT()
  const generate = useGenerate(configId)
  const impactText = useImpactText()
  // One project's files, or a summary of them all when nothing says which project is meant.
  const shown = impactFor(impacts, projectId)
  const impact = shown?.impact ?? null
  const latest = shown?.latestGeneration ?? null
  const label = useGenerateLabel(impacts, shown)

  const run = () => {
    generate.mutate(undefined, {
      onSuccess: (generations) => {
        toast.success(t.agents.generated)
        // This project's, when its files were among those made.
        const own = generations.find(
          (generation) => shown && generation.projectId === (shown.project?.id ?? null),
        )
        if (own) onShowGeneration(own.id)
      },
      onError: (error) => toast.error(getErrorMessage(error, t.agents.failed)),
    })
  }

  const action = (
    <Button onClick={run} disabled={generate.isPending} aria-busy={generate.isPending || undefined}>
      <SparklesIcon /> {label}
    </Button>
  )
  const view = latest && (
    <Button
      variant="outline"
      onClick={() => {
        onShowGeneration(latest.id)
      }}
    >
      <FileTextIcon /> {t.agents.viewLatest}
    </Button>
  )

  if (!shown) return <ProjectsStanding impacts={impacts} action={action} />
  if (latest && impact?.stale)
    return (
      <Alert variant="warning">
        <AlertTitle>{t.agents.staleTitle}</AlertTitle>
        <AlertDescription>{impactText(impact)}</AlertDescription>
        <div className="col-start-2 mt-2 flex flex-wrap gap-2">
          {view}
          {action}
        </div>
      </Alert>
    )
  return (
    <Alert variant={latest ? 'success' : 'default'}>
      <AlertTitle>{latest ? t.agents.upToDate : t.agents.neverGenerated}</AlertTitle>
      <AlertDescription>{t.agents.intro}</AlertDescription>
      <div className="col-start-2 mt-2 flex flex-wrap gap-2">
        {view}
        {action}
      </div>
    </Alert>
  )
}

function NotesCard({ configId, config }: { configId: number; config: AgentConfig }) {
  const t = useT()
  const save = useUpdateAgentConfig(configId)
  const form = useAppForm({
    defaultValues: { notes: config.notes ?? '' },
    validators: {
      onSubmit: z.object({
        notes: z.string().max(NOTES_MAX_LENGTH, t.agents.textTooLong(NOTES_MAX_LENGTH)),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await save.mutateAsync({ notes: value.notes.trim() ? value.notes : null })
        toast.success(t.agents.notesSaved)
      } catch (error) {
        toast.error(getErrorMessage(error, t.agents.failed))
      }
    },
  })
  return (
    <SettingsSection title={t.agents.notesTitle} description={t.agents.notesHint} form={form}>
      <form.AppField name="notes">
        {(field) => (
          <field.TextareaField
            label={t.agents.notesTitle}
            hideLabel
            rows={6}
            maxCount={NOTES_MAX_LENGTH}
          />
        )}
      </form.AppField>
    </SettingsSection>
  )
}

function TargetsCard({ configId, config }: { configId: number; config: AgentConfig }) {
  const t = useT()
  const save = useUpdateAgentConfig(configId)
  const options = useTargetOptions()
  const form = useAppForm({
    defaultValues: { targets: config.targets },
    validators: {
      onSubmit: z.object({ targets: z.array(z.enum(TARGETS)).min(1, t.agents.targetsRequired) }),
    },
    onSubmit: async ({ value }) => {
      try {
        await save.mutateAsync({ targets: value.targets })
        toast.success(t.agents.targetsSaved)
      } catch (error) {
        toast.error(getErrorMessage(error, t.agents.failed))
      }
    },
  })
  return (
    <SettingsSection title={t.agents.targetsLabel} description={t.agents.targetsHint} form={form}>
      <form.AppField name="targets">
        {(field) => (
          <field.CheckboxCardField label={t.agents.targetsLabel} hideLabel options={options} />
        )}
      </form.AppField>
    </SettingsSection>
  )
}

/** Deleting the configuration, as the settings block ends a page: its name is typed to confirm. */
function DeleteConfig({
  configId,
  config,
  onDeleted,
}: {
  configId: number
  config: AgentConfig
  onDeleted: () => void
}) {
  const t = useT()
  const remove = useDeleteAgentConfig(configId)
  const text = t.agents.deleteText(config.projects.map(({ name }) => name))
  return (
    <DangerZone
      description={text}
      actionLabel={t.agents.deleteConfig}
      confirmTitle={t.agents.deleteTitle}
      confirmDescription={text}
      resourceName={config.name}
      pending={remove.isPending}
      onConfirm={async () => {
        try {
          await remove.mutateAsync()
          toast.success(t.agents.deleted)
          onDeleted()
        } catch (error) {
          toast.error(getErrorMessage(error, t.agents.failed))
        }
      }}
    />
  )
}

/** Asks before deleting a configuration: from its own page and from the list's menu. */
export function DeleteAgentConfigDialog({
  config,
  open,
  onOpenChange,
  onDeleted,
}: {
  config: AgentConfigListed
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted?: () => void
}) {
  const t = useT()
  const remove = useDeleteAgentConfig(config.id)
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t.agents.deleteTitle}</AlertDialogTitle>
          <AlertDialogDescription>
            {t.agents.deleteText(config.projects.map(({ name }) => name))}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t.agents.cancel}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={async () => {
              try {
                await remove.mutateAsync()
                toast.success(t.agents.deleted)
                onDeleted?.()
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
  )
}
