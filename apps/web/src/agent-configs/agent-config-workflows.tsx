// Agent workflows of a configuration (behind the `agent-workflows` flag): the steps its coding
// agents follow, one drawing per kind of work. They start from a ready-made method or from a start
// and an end, then open in the editor. Each finished one becomes a skill at the next generation.
import { BookCopyIcon, BookmarkPlusIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import * as React from 'react'

import { NewWorkflowForm } from '@/agent-configs/new-workflow-form'
import { type TemplateEntry, useTemplateEntries } from '@/agent-configs/workflow-template-entries'
import { TemplateItem } from '@/agent-configs/workflow-template-item'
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
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { SearchInput } from '@/components/ui/input-group'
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
import { presetRank } from '@/lib/agent-role-fields'
import { roleErrorMessage } from '@/lib/agent-roles'
import {
  type AgentWorkflow,
  useCreateTemplate,
  useCreateWorkflow,
  useDeleteWorkflow,
} from '@/lib/agent-workflows'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'
import { WORKFLOWS_MAX, workflowSlug } from '@/lib/workflow-graph'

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
        <CardDescription className="max-sm:col-span-2">{t.workflows.hint}</CardDescription>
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
  const keep = useCreateTemplate()
  const problems = workflow.problems.length
  return (
    <Item variant="outline" size="sm" className="items-start">
      <ItemContent className="min-w-0 basis-60 gap-1.5">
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
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          disabled={keep.isPending}
          aria-label={t.workflows.keepOne(workflow.name)}
          title={t.workflows.keep}
          onClick={() => {
            keep.mutate(
              { workflowId: workflow.id },
              {
                onSuccess: ({ template }) => toast.success(t.workflows.kept(template.name)),
                onError: (error) => toast.error(roleErrorMessage(error, t.workflows.failed)),
              },
            )
          }}
        >
          <BookmarkPlusIcon />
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

/**
 * The owner's templates, then the ready-made ones; one is copied into the configuration, with its
 * agents if asked.
 */
function Templates({
  configId,
  onCreated,
}: {
  configId: number
  onCreated: (workflowId: number) => void
}) {
  const t = useT()
  const templates = useTemplateEntries()
  const create = useCreateWorkflow(configId)
  const rolesEnabled = useFeature('agent-roles')
  const [withRoles, setWithRoles] = React.useState(true)
  const [search, setSearch] = React.useState('')
  const id = React.useId()
  const withTeams = templates.entries.some((entry) => entry.teams.length > 0)
  const shown = templates.entries.filter(({ name, hint }) => presetRank(name, search, [hint]) > 0)

  const add = (start: TemplateEntry['start']) => {
    create.mutate(
      { ...start, withRoles: rolesEnabled && withRoles },
      {
        onSuccess: ({ workflow, ledInstead }) => {
          toast.success(t.workflows.added(workflow.name))
          if (ledInstead.length > 0) toast.warning(t.workflows.ledInstead(ledInstead.join(', ')))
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
      <SearchInput
        value={search}
        onValueChange={setSearch}
        placeholder={t.workflows.templatesSearch}
        aria-label={t.workflows.templatesSearch}
      />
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
            <FieldLabel htmlFor={id}>
              {withTeams ? t.workflows.withTeams : t.workflows.withRoles}
            </FieldLabel>
            <FieldDescription id={`${id}-hint`}>
              {withTeams ? t.workflows.withTeamsHint : t.workflows.withRolesHint}
            </FieldDescription>
          </FieldContent>
        </Field>
      )}
      {templates.isPending && <Skeleton className="h-64 w-full" />}
      {templates.isError && (
        <p className="m-0 text-[13px] text-destructive">{t.workflows.templatesFailed}</p>
      )}
      {templates.entries.length > 0 && shown.length === 0 && (
        <p className="m-0 text-[13px] text-muted-foreground">{t.workflows.templatesNoMatch}</p>
      )}
      <ItemGroup className="gap-2" aria-busy={create.isPending || undefined}>
        {shown.map((entry) => (
          <TemplateItem key={entry.key} entry={entry}>
            <Button
              variant="outline"
              size="sm"
              disabled={create.isPending}
              aria-label={t.workflows.templateAddOne(entry.name)}
              onClick={() => {
                add(entry.start)
              }}
            >
              <PlusIcon /> {t.workflows.templateAdd}
            </Button>
          </TemplateItem>
        ))}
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
  return (
    <NewWorkflowForm
      title={t.workflows.createTitle}
      submitLabel={t.workflows.create}
      onCancel={onCancel}
      onSubmit={async (fields) => {
        const slug = workflowSlug(
          fields.name,
          config.workflows.map((workflow) => workflow.slug),
        )
        const { workflow } = await create.mutateAsync({ slug, ...fields })
        onCreated(workflow.id)
      }}
    />
  )
}
