// Agent workflows of a configuration (behind the `agent-workflows` flag): the steps its coding
// agents follow, one drawing per kind of work. They start from a ready-made method or from a start
// and an end, then open in the editor. Each finished one becomes a skill at the next generation.
import { BookCopyIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import * as React from 'react'
import { z } from 'zod'

import { useLocalized } from '@/agent-configs/catalog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { useAppForm } from '@/components/ui/form'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@/components/ui/item'
import { Popconfirm } from '@/components/ui/popconfirm'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import type { AgentConfig } from '@/lib/agent-configs'
import { roleErrorMessage } from '@/lib/agent-roles'
import {
  type AgentWorkflow,
  useCreateWorkflow,
  useDeleteWorkflow,
  useWorkflowTemplates,
  type WorkflowTemplate,
} from '@/lib/agent-workflows'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'
import {
  EMPTY_GRAPH,
  WORKFLOW_DESCRIPTION_MAX_LENGTH,
  WORKFLOW_NAME_MAX_LENGTH,
  WORKFLOWS_MAX,
  workflowSlug,
} from '@/lib/workflow-graph'

export function AgentConfigWorkflows({
  configId,
  config,
  onOpen,
}: {
  configId: number
  config: AgentConfig
  onOpen: (workflowId: number) => void
}) {
  const t = useT()
  const [dialog, setDialog] = React.useState<'templates' | 'new' | null>(null)
  const addRef = React.useRef<HTMLButtonElement>(null)
  const full = config.workflows.length >= WORKFLOWS_MAX
  const close = () => {
    setDialog(null)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle id="agent-workflows-title">{t.workflows.title}</CardTitle>
        <CardDescription>{t.workflows.hint}</CardDescription>
        <CardAction className="flex flex-wrap justify-end gap-2 max-sm:col-span-2 max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:justify-start">
          <Button
            ref={addRef}
            variant="outline"
            size="sm"
            disabled={full}
            onClick={() => {
              setDialog('templates')
            }}
          >
            <BookCopyIcon /> {t.workflows.fromTemplate}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={full}
            onClick={() => {
              setDialog('new')
            }}
          >
            <PlusIcon /> {t.workflows.create}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {full && (
          <p className="m-0 text-[13px] text-muted-foreground">{t.workflows.full(WORKFLOWS_MAX)}</p>
        )}
        {config.workflows.length === 0 ? (
          <Empty className="border py-6">
            <EmptyHeader>
              <EmptyTitle className="text-[14px] font-normal text-muted-foreground">
                {t.workflows.empty}
              </EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup aria-labelledby="agent-workflows-title" className="gap-2">
            {config.workflows.map((workflow) => (
              <WorkflowItem
                key={workflow.id}
                configId={configId}
                workflow={workflow}
                onOpen={() => {
                  onOpen(workflow.id)
                }}
                onDeleted={() => addRef.current?.focus()}
              />
            ))}
          </ItemGroup>
        )}
      </CardContent>
      <Dialog open={dialog !== null} onOpenChange={close}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          {dialog === 'templates' && <Templates configId={configId} onCreated={onOpen} />}
          {dialog === 'new' && (
            <NewWorkflow configId={configId} config={config} onCreated={onOpen} onCancel={close} />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  )
}

function WorkflowItem({
  configId,
  workflow,
  onOpen,
  onDeleted,
}: {
  configId: number
  workflow: AgentWorkflow
  onOpen: () => void
  onDeleted: () => void
}) {
  const t = useT()
  const remove = useDeleteWorkflow(configId)
  const problems = workflow.problems.length
  return (
    <Item variant="outline" size="sm" className="items-start">
      <ItemContent className="min-w-0 gap-1.5">
        <ItemTitle className="flex flex-wrap items-center gap-2">
          {workflow.name}
          <code className="font-mono text-[12px] font-normal text-muted-foreground">
            workflow-{workflow.slug}
          </code>
          {problems > 0 && <Badge variant="warning">{t.workflows.draft(problems)}</Badge>}
        </ItemTitle>
        <ItemDescription className="line-clamp-2">{workflow.description}</ItemDescription>
        <p className="m-0 text-[13px] text-muted-foreground">
          {t.workflows.steps(workflow.graph.nodes.filter((node) => node.kind === 'step').length)}
        </p>
      </ItemContent>
      <ItemActions>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t.workflows.openOne(workflow.name)}
          onClick={onOpen}
        >
          <PencilIcon /> {t.workflows.open}
        </Button>
        <Popconfirm
          title={t.workflows.removeTitle(workflow.name)}
          description={t.workflows.removeText}
          confirmLabel={t.workflows.remove}
          cancelLabel={t.workflows.cancel}
          destructive
          align="end"
          onConfirm={async () => {
            try {
              await remove.mutateAsync(workflow.id)
              toast.success(t.workflows.removed)
              onDeleted()
            } catch (error) {
              toast.error(roleErrorMessage(error, t.workflows.failed))
            }
          }}
        >
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={t.workflows.removeOne(workflow.name)}
          >
            <Trash2Icon />
          </Button>
        </Popconfirm>
      </ItemActions>
    </Item>
  )
}

/** The ready-made workflows; one is copied into the configuration, with its agents if asked. */
function Templates({
  configId,
  onCreated,
}: {
  configId: number
  onCreated: (workflowId: number) => void
}) {
  const t = useT()
  const localized = useLocalized()
  const templates = useWorkflowTemplates(true)
  const create = useCreateWorkflow(configId)
  const rolesEnabled = useFeature('agent-roles')
  const [withRoles, setWithRoles] = React.useState(true)
  const id = React.useId()

  const add = (template: WorkflowTemplate) => {
    create.mutate(
      { template: template.slug, withRoles: rolesEnabled && withRoles },
      {
        onSuccess: ({ workflow }) => {
          toast.success(t.workflows.added(workflow.name))
          onCreated(workflow.id)
        },
        onError: (error) => toast.error(roleErrorMessage(error, t.workflows.failed)),
      },
    )
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t.workflows.templatesTitle}</DialogTitle>
        <DialogDescription>{t.workflows.templatesDescription}</DialogDescription>
      </DialogHeader>
      {rolesEnabled && (
        <Field orientation="horizontal">
          <Checkbox
            id={id}
            aria-describedby={`${id}-hint`}
            checked={withRoles}
            onCheckedChange={(checked) => {
              setWithRoles(checked === true)
            }}
          />
          <FieldContent>
            <FieldLabel htmlFor={id}>{t.workflows.withRoles}</FieldLabel>
            <FieldDescription id={`${id}-hint`}>{t.workflows.withRolesHint}</FieldDescription>
          </FieldContent>
        </Field>
      )}
      {templates.isPending && <Skeleton className="h-64 w-full" />}
      {templates.isError && (
        <p className="m-0 text-[13px] text-destructive">{t.workflows.templatesFailed}</p>
      )}
      <ItemGroup className="gap-2" aria-busy={create.isPending || undefined}>
        {templates.data?.map((template) => {
          const name = localized(template.label)
          return (
            <Item key={template.slug} variant="outline" size="sm" className="items-start">
              <ItemContent className="min-w-0 gap-1">
                <ItemTitle>{name}</ItemTitle>
                <ItemDescription className="line-clamp-none">
                  {localized(template.hint)}
                </ItemDescription>
                <p className="m-0 text-[13px] text-muted-foreground">
                  {t.workflows.steps(template.steps)}
                  {template.roles.length > 0 && (
                    <>
                      {' · '}
                      {t.workflows.templateAgents(
                        template.roles.map((role) => role.name).join(', '),
                      )}
                    </>
                  )}
                </p>
                {template.source && (
                  <p className="m-0 text-[13px] text-muted-foreground">
                    {t.workflows.source}{' '}
                    <a
                      href={template.source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary-text underline underline-offset-4"
                    >
                      {template.source.name}
                    </a>
                  </p>
                )}
              </ItemContent>
              <ItemActions>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={create.isPending}
                  aria-label={t.workflows.templateAddOne(name)}
                  onClick={() => {
                    add(template)
                  }}
                >
                  <PlusIcon /> {t.workflows.templateAdd}
                </Button>
              </ItemActions>
            </Item>
          )
        })}
      </ItemGroup>
    </>
  )
}

/** A workflow of the owner's own: its name and when to use it, then a start and an end to fill. */
function NewWorkflow({
  configId,
  config,
  onCreated,
  onCancel,
}: {
  configId: number
  config: AgentConfig
  onCreated: (workflowId: number) => void
  onCancel: () => void
}) {
  const t = useT()
  const create = useCreateWorkflow(configId)
  const required = (max: number) =>
    z.string().trim().min(1, t.workflows.required).max(max, t.workflows.tooLong(max))
  const form = useAppForm({
    defaultValues: { name: '', description: '' },
    validators: {
      onSubmit: z.object({
        name: required(WORKFLOW_NAME_MAX_LENGTH).refine(
          (name) => workflowSlug(name, []) !== '',
          t.workflows.nameInvalid,
        ),
        description: required(WORKFLOW_DESCRIPTION_MAX_LENGTH),
      }),
    },
    onSubmit: async ({ value }) => {
      const name = value.name.trim()
      const taken = config.workflows.map((workflow) => workflow.slug)
      try {
        const { workflow } = await create.mutateAsync({
          slug: workflowSlug(name, taken),
          name,
          description: value.description.trim().replace(/\s+/g, ' '),
          graph: EMPTY_GRAPH,
        })
        onCreated(workflow.id)
      } catch (error) {
        toast.error(roleErrorMessage(error, t.workflows.failed))
      }
    },
  })
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t.workflows.createTitle}</DialogTitle>
        <DialogDescription>{t.workflows.createHint}</DialogDescription>
      </DialogHeader>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void form.handleSubmit()
        }}
      >
        <form.AppForm>
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                label={t.workflows.name}
                description={t.workflows.nameHint}
                autoComplete="off"
              />
            )}
          </form.AppField>
          <form.AppField name="description">
            {(field) => (
              <field.TextareaField
                label={t.workflows.description}
                description={t.workflows.descriptionHint}
                rows={2}
                maxCount={WORKFLOW_DESCRIPTION_MAX_LENGTH}
              />
            )}
          </form.AppField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              {t.workflows.cancel}
            </Button>
            <form.SubmitButton>{t.workflows.create}</form.SubmitButton>
          </DialogFooter>
        </form.AppForm>
      </form>
    </>
  )
}
