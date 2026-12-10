// A configuration: where its files stand (impact) with "Generate" as the main action, then one
// section at a time (`?section=`): the rules, roles, tools and skills it holds, its tests, and its
// settings (the project notes, the coding tools, deleting it).
import { FileTextIcon, SparklesIcon, Trash2Icon } from 'lucide-react'
import * as React from 'react'
import { z } from 'zod'

import { AgentConfigEvals } from '@/agent-configs/agent-config-evals'
import { AgentConfigRoles } from '@/agent-configs/agent-config-roles'
import { AgentConfigRules } from '@/agent-configs/agent-config-rules'
import { AgentConfigSkills } from '@/agent-configs/agent-config-skills'
import { AgentConfigTools } from '@/agent-configs/agent-config-tools'
import { type AgentConfigSection, isNotFound, useTargetOptions } from '@/agent-configs/catalog'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useAppForm } from '@/components/ui/form'
import { toast } from '@/components/ui/sonner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useIsMobile } from '@/hooks/use-mobile'
import {
  type AgentConfig,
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
  impact,
  packs,
  section,
  onSectionChange,
  run,
  onBrowse,
  onShowGeneration,
  onDeleted,
}: {
  configId: number
  config: AgentConfig
  impact: AgentImpact
  packs: RulePack[]
  /** The section shown: the tests for a test to show, else the rules. */
  section?: AgentConfigSection
  onSectionChange: (section: AgentConfigSection) => void
  /** A convention test to show at once. */
  run?: number
  /** Opens the catalog of ready-made rules, on one group when its slot is given. */
  onBrowse: (slot?: string) => void
  onShowGeneration: (id: number) => void
  onDeleted: () => void
}) {
  const t = useT()
  const roles = useFeature('agent-roles')
  const tools = useFeature('agent-tools')
  const isMobile = useIsMobile()
  // The server cannot run tests (no sandbox service): no section for them.
  const runs = useEvalRuns(configId, 1)
  const testable = !(runs.isError && isNotFound(runs.error))

  const sections: { id: AgentConfigSection; label: string; count?: number }[] = [
    {
      id: 'rules',
      label: t.agents.rulesTitle,
      count: config.readyRules.length + config.rules.length,
    },
    ...(roles ? [{ id: 'roles' as const, label: t.roles.title, count: config.roles.length }] : []),
    ...(tools ? [{ id: 'tools' as const, label: t.tools.title, count: config.tools.length }] : []),
    { id: 'skills', label: t.agents.sections.skills, count: config.skills.length },
    ...(testable ? [{ id: 'tests' as const, label: t.agents.sections.tests }] : []),
    { id: 'settings', label: t.agents.sections.settings },
  ]
  const wanted = section ?? (run === undefined ? 'rules' : 'tests')
  const active = sections.some(({ id }) => id === wanted) ? wanted : 'rules'

  return (
    <div className="flex flex-col gap-6">
      <GenerateBar
        configId={configId}
        config={config}
        impact={impact}
        onShowGeneration={onShowGeneration}
      />
      <Tabs
        orientation={isMobile ? 'horizontal' : 'vertical'}
        value={active}
        onValueChange={(next) => {
          onSectionChange(next as AgentConfigSection)
        }}
        className="md:gap-8"
      >
        <TabsList
          aria-label={t.agents.sections.label}
          className="max-md:max-w-full max-md:justify-start max-md:overflow-x-auto md:sticky md:top-20 md:w-52 md:shrink-0"
        >
          {sections.map(({ id, label, count }) => (
            <TabsTrigger key={id} value={id}>
              {label}
              {count !== undefined && <Badge className="md:ml-auto">{count}</Badge>}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="rules" className="min-w-0">
          <AgentConfigRules configId={configId} config={config} packs={packs} onBrowse={onBrowse} />
        </TabsContent>
        <TabsContent value="roles" className="min-w-0">
          <AgentConfigRoles configId={configId} config={config} />
        </TabsContent>
        <TabsContent value="tools" className="min-w-0">
          <AgentConfigTools configId={configId} config={config} />
        </TabsContent>
        <TabsContent value="skills" className="min-w-0">
          <AgentConfigSkills configId={configId} config={config} />
        </TabsContent>
        <TabsContent value="tests" className="min-w-0">
          <AgentConfigEvals configId={configId} name={config.name} packs={packs} run={run} />
        </TabsContent>
        <TabsContent value="settings" className="flex min-w-0 flex-col gap-6">
          <div className="grid items-start gap-6 xl:grid-cols-2">
            <NotesCard configId={configId} config={config} />
            <TargetsCard configId={configId} config={config} />
          </div>
          <DeleteConfig configId={configId} onDeleted={onDeleted} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

/** What the impact says, as one sentence: the changed groups of rules and the files they touch. */
function useImpactText() {
  const t = useT()
  return (impact: NonNullable<AgentImpact>) => {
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

function GenerateBar({
  configId,
  config,
  impact,
  onShowGeneration,
}: {
  configId: number
  config: AgentConfig
  impact: AgentImpact
  onShowGeneration: (id: number) => void
}) {
  const t = useT()
  const generate = useGenerate(configId)
  const impactText = useImpactText()
  const latest = config.latestGeneration
  const stale = impact?.stale ?? false

  const run = () => {
    generate.mutate(undefined, {
      onSuccess: (generation) => {
        toast.success(t.agents.generated)
        onShowGeneration(generation.id)
      },
      onError: (error) => toast.error(getErrorMessage(error, t.agents.failed)),
    })
  }

  const action = (
    <Button onClick={run} disabled={generate.isPending} aria-busy={generate.isPending || undefined}>
      <SparklesIcon /> {latest ? t.agents.regenerate : t.agents.generate}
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

  if (latest && stale && impact)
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
    <Card>
      <CardHeader>
        <CardTitle>{t.agents.notesTitle}</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void form.handleSubmit()
          }}
        >
          <form.AppForm>
            <form.AppField name="notes">
              {(field) => (
                <field.TextareaField
                  label={t.agents.notesTitle}
                  hideLabel
                  description={t.agents.notesHint}
                  rows={6}
                  maxCount={NOTES_MAX_LENGTH}
                />
              )}
            </form.AppField>
            <div className="flex justify-end">
              <form.SubmitButton variant="outline">{t.agents.save}</form.SubmitButton>
            </div>
          </form.AppForm>
        </form>
      </CardContent>
    </Card>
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
    <Card>
      <CardHeader>
        <CardTitle>{t.agents.targetsLabel}</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void form.handleSubmit()
          }}
        >
          <form.AppForm>
            <form.AppField name="targets">
              {(field) => (
                <field.CheckboxCardField
                  label={t.agents.targetsLabel}
                  hideLabel
                  description={t.agents.targetsHint}
                  options={options}
                />
              )}
            </form.AppField>
            <div className="flex justify-end">
              <form.SubmitButton variant="outline">{t.agents.save}</form.SubmitButton>
            </div>
          </form.AppForm>
        </form>
      </CardContent>
    </Card>
  )
}

function DeleteConfig({ configId, onDeleted }: { configId: number; onDeleted: () => void }) {
  const t = useT()
  const [open, setOpen] = React.useState(false)
  return (
    <div className="flex justify-end">
      <Button
        variant="ghost"
        onClick={() => {
          setOpen(true)
        }}
      >
        <Trash2Icon /> {t.agents.deleteConfig}
      </Button>
      <DeleteAgentConfigDialog
        configId={configId}
        open={open}
        onOpenChange={setOpen}
        onDeleted={onDeleted}
      />
    </div>
  )
}

/** Asks before deleting a configuration: from its own page and from the list's menu. */
export function DeleteAgentConfigDialog({
  configId,
  open,
  onOpenChange,
  onDeleted,
}: {
  configId: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted?: () => void
}) {
  const t = useT()
  const remove = useDeleteAgentConfig(configId)
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t.agents.deleteTitle}</AlertDialogTitle>
          <AlertDialogDescription>{t.agents.deleteText}</AlertDialogDescription>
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
