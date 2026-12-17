// One workflow in the node editor: its steps, who does them, its checks and its loops, with its
// name and when to use it above. Nothing is saved until "Save"; leaving before asks first.
import { useBlocker } from '@tanstack/react-router'
import { ArrowLeftIcon } from 'lucide-react'
import * as React from 'react'

import { AgentConfigWorkflows } from '@/agent-configs/agent-config-workflows'
import { type Named, useWorkflowKinds } from '@/agent-configs/workflow-kinds'
import type { WhoOptions } from '@/agent-configs/workflow-who-field'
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
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NodeEditor } from '@/components/ui/node-editor'
import { toast } from '@/components/ui/sonner'
import type { AgentConfig } from '@/lib/agent-configs'
import { roleErrorMessage } from '@/lib/agent-roles'
import { type AgentWorkflow, type TemplateFields, useUpdateWorkflow } from '@/lib/agent-workflows'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'
import {
  fromEditorGraph,
  sameGraph,
  toEditorGraph,
  tooLong,
  WORKFLOW_DESCRIPTION_MAX_LENGTH,
  WORKFLOW_NAME_MAX_LENGTH,
  type WorkflowGraph,
} from '@/lib/workflow-graph'

/** A workflow of a configuration, or a template (no slug). */
export type Edited = Pick<
  AgentWorkflow,
  'name' | 'description' | 'graph' | 'problems' | 'missing'
> & { slug?: string }
const NO_TOOLS: Named[] = []

/**
 * The API's problems as the cards show them, as of the last save, but for the ones the editor sees
 * by itself as the graph changes: an empty required field, an output of a check left loose.
 */
function useIssues(workflow: Edited, graph: WorkflowGraph, teams: WhoOptions['teams']) {
  const t = useT().workflows
  const long = JSON.stringify(tooLong(graph))
  return React.useMemo(() => {
    const gates = new Set(
      workflow.graph.nodes.filter((node) => node.kind === 'gate').map((node) => node.id),
    )
    return [
      ...workflow.problems.flatMap(({ code, nodeId }) => {
        if (nodeId === null) return []
        if (code === 'empty_text' && !gates.has(nodeId)) return []
        if (code === 'output_unconnected' && gates.has(nodeId)) return []
        return [{ nodeId, message: t.problems[code] }]
      }),
      ...workflow.missing.map(({ nodeId, kind, slug }) => ({
        nodeId,
        message: {
          role: t.missingRole,
          tool: t.missingTool,
          // One that is still there is incomplete.
          team: teams.some((team) => team.slug === slug) ? t.incompleteTeam : t.missingTeam,
        }[kind](slug),
      })),
      ...(JSON.parse(long) as ReturnType<typeof tooLong>).map(({ nodeId, max }) => ({
        nodeId,
        message: t.tooLong(max),
      })),
    ]
  }, [t, workflow, teams, long])
}

function LeaveDialog({ changed }: { changed: boolean }) {
  const t = useT()
  const blocker = useBlocker({
    shouldBlockFn: () => changed,
    enableBeforeUnload: changed,
    withResolver: true,
  })
  return (
    <AlertDialog
      open={blocker.status === 'blocked'}
      onOpenChange={(open) => {
        if (!open) blocker.reset?.()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t.workflows.leaveTitle}</AlertDialogTitle>
          <AlertDialogDescription>{t.workflows.leaveText}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t.workflows.stay}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => blocker.proceed?.()}>
            {t.workflows.leave}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** A text above the canvas, with what is wrong with it. */
function TextField({
  label,
  hint,
  value,
  max,
  onChange,
}: {
  label: string
  hint?: string
  value: string
  max: number
  onChange: (value: string) => void
}) {
  const t = useT().workflows
  const id = React.useId()
  const blank = value.trim() === ''
  return (
    <Field data-invalid={blank || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={value}
        maxLength={max}
        autoComplete="off"
        aria-invalid={blank || undefined}
        aria-describedby={`${id}-hint`}
        onChange={(e) => {
          onChange(e.target.value)
        }}
      />
      {blank ? (
        <FieldError id={`${id}-hint`}>{t.required}</FieldError>
      ) : (
        <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>
      )}
    </Field>
  )
}

/** Knows no configuration: what is edited, who and which tools are on offer, and where to save. */
export function WorkflowEditor({
  workflow,
  texts,
  roles,
  teams,
  tools,
  newTeam,
  saving,
  onSave,
  onBack,
}: Pick<WhoOptions, 'roles' | 'teams' | 'newTeam'> & {
  workflow: Edited
  /** What is said above the canvas while something is missing, and on the way back. */
  texts: { draftTitle: string; draftText: string; back: string }
  tools: readonly Named[]
  saving: boolean
  onSave: (next: TemplateFields) => Promise<void>
  onBack: () => void
}) {
  const t = useT()
  const kinds = useWorkflowKinds({ roles, teams, tools, newTeam })
  const [name, setName] = React.useState(workflow.name)
  const [description, setDescription] = React.useState(workflow.description)
  const [edited, setEdited] = React.useState(() => toEditorGraph(workflow.graph))
  const graph = React.useMemo(() => fromEditorGraph(edited), [edited])
  const issues = useIssues(workflow, graph, teams)

  const changed =
    name.trim() !== workflow.name ||
    description.trim() !== workflow.description ||
    !sameGraph(graph, workflow.graph)
  const savable = name.trim() !== '' && description.trim() !== '' && tooLong(graph).length === 0
  const general = workflow.problems.filter(({ nodeId }) => nodeId === null)

  return (
    <div className="flex flex-col gap-4">
      <Button variant="ghost" className="w-fit" onClick={onBack}>
        <ArrowLeftIcon /> {texts.back}
      </Button>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <TextField
          label={t.workflows.name}
          hint={workflow.slug ? `workflow-${workflow.slug}` : t.workflows.nameHint}
          value={name}
          max={WORKFLOW_NAME_MAX_LENGTH}
          onChange={setName}
        />
        <TextField
          label={t.workflows.description}
          hint={t.workflows.descriptionHint}
          value={description}
          max={WORKFLOW_DESCRIPTION_MAX_LENGTH}
          onChange={setDescription}
        />
      </div>
      {workflow.problems.length > 0 && (
        <Alert variant="warning">
          <AlertTitle>{texts.draftTitle}</AlertTitle>
          <AlertDescription>
            {[texts.draftText, ...general.map(({ code }) => t.workflows.problems[code])].join(' ')}
          </AlertDescription>
        </Alert>
      )}
      <NodeEditor
        kinds={kinds}
        value={edited}
        onValueChange={setEdited}
        runnable={false}
        issues={issues}
        height={640}
        label={t.workflows.canvas(workflow.name)}
        actions={
          <Button
            size="sm"
            disabled={!changed || !savable || saving}
            aria-busy={saving || undefined}
            onClick={() =>
              void onSave({ name: name.trim(), description: description.trim(), graph })
            }
          >
            {t.workflows.save}
          </Button>
        }
      />
      <LeaveDialog changed={changed} />
    </div>
  )
}

/** A workflow of a configuration; the list, with a word about it, when it is gone. */
export function AgentConfigWorkflowEditor({
  configId,
  config,
  workflowId,
  onOpen,
  onBack,
}: {
  configId: number
  config: AgentConfig
  workflowId: number
  onOpen: (workflowId: number) => void
  onBack: () => void
}) {
  const t = useT()
  const update = useUpdateWorkflow(configId)
  const rolesEnabled = useFeature('agent-roles')
  // Without the flag, steps keep their stored tools and the panel does not show them.
  const tools = useFeature('agent-tools') ? config.tools : NO_TOOLS
  const withTeams = useFeature('agent-teams') && rolesEnabled
  const newTeam = React.useMemo(
    () => (withTeams ? { configId, config } : undefined),
    [withTeams, configId, config],
  )
  const workflow = config.workflows.find((item) => item.id === workflowId)

  if (!workflow)
    return (
      <div className="flex flex-col gap-4">
        <Button variant="ghost" className="w-fit" onClick={onBack}>
          <ArrowLeftIcon /> {t.workflows.back}
        </Button>
        <Alert variant="warning">
          <AlertTitle>{t.workflows.gone}</AlertTitle>
        </Alert>
        <AgentConfigWorkflows configId={configId} config={config} onOpen={onOpen} />
      </div>
    )
  return (
    <WorkflowEditor
      key={workflow.id}
      workflow={workflow}
      texts={t.workflows}
      roles={config.roles}
      teams={config.teams}
      newTeam={newTeam}
      tools={tools}
      saving={update.isPending}
      onBack={onBack}
      onSave={async (next) => {
        try {
          const saved = await update.mutateAsync({ workflowId, ...next })
          if (saved.workflow.problems.length > 0) toast.warning(t.workflows.savedDraft)
          else toast.success(t.workflows.saved)
        } catch (error) {
          toast.error(roleErrorMessage(error, t.workflows.failed))
        }
      }}
    />
  )
}
