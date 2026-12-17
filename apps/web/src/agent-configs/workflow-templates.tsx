// The workflow templates of the account, to edit, duplicate and delete, and the ready-made ones, to
// look at and duplicate. A template is copied into a configuration, so changing one changes nothing
// that was started from it.
import { ArrowLeftIcon, CopyIcon, EyeIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import * as React from 'react'

import { WorkflowEditor } from '@/agent-configs/agent-config-workflow-editor'
import { NewWorkflowForm } from '@/agent-configs/new-workflow-form'
import { type Named, useWorkflowKinds } from '@/agent-configs/workflow-kinds'
import { type TemplateEntry, useTemplateEntries } from '@/agent-configs/workflow-template-entries'
import { TemplateItem } from '@/agent-configs/workflow-template-item'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { ItemGroup } from '@/components/ui/item'
import { NodeEditor } from '@/components/ui/node-editor'
import { Popconfirm } from '@/components/ui/popconfirm'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import { roleErrorMessage } from '@/lib/agent-roles'
import {
  type OwnTemplate,
  useCreateTemplate,
  useDeleteTemplate,
  useUpdateTemplate,
  useWorkflowTemplates,
} from '@/lib/agent-workflows'
import { useT } from '@/lib/locale'
import { TEMPLATES_MAX, toEditorGraph } from '@/lib/workflow-graph'

const NO_TOOLS: Named[] = []
const NO_MISSING: never[] = []

export function WorkflowTemplates({
  templateId,
  onOpen,
  onBack,
}: {
  /** The template open in its editor. */
  templateId?: number
  onOpen: (templateId: number) => void
  onBack: () => void
}) {
  const t = useT()
  const templates = useWorkflowTemplates(true)
  if (templates.isPending) return <Skeleton className="h-64 w-full" />
  // With data, a failed refetch keeps the screen: an editor open on it would lose its changes.
  if (templates.isLoadingError)
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.workflows.templatesFailed}</AlertTitle>
      </Alert>
    )
  if (templateId === undefined) return <TemplateLists onOpen={onOpen} />
  const template = templates.data.own.find((item) => item.id === templateId)
  if (template) return <TemplateEditor key={template.id} template={template} onBack={onBack} />
  return (
    <div className="flex flex-col gap-4">
      <Button variant="ghost" className="w-fit" onClick={onBack}>
        <ArrowLeftIcon /> {t.workflows.templateBack}
      </Button>
      <Alert variant="warning">
        <AlertTitle>{t.workflows.templateGone}</AlertTitle>
      </Alert>
      <TemplateLists onOpen={onOpen} />
    </div>
  )
}

function TemplateEditor({ template, onBack }: { template: OwnTemplate; onBack: () => void }) {
  const t = useT()
  const update = useUpdateTemplate()
  const workflow = React.useMemo(() => ({ ...template, missing: NO_MISSING }), [template])
  return (
    <WorkflowEditor
      workflow={workflow}
      texts={{
        draftTitle: t.workflows.templateDraftTitle,
        draftText: t.workflows.templateDraftText,
        back: t.workflows.templateBack,
      }}
      roles={template.roles}
      teams={template.teams}
      tools={NO_TOOLS}
      saving={update.isPending}
      onBack={onBack}
      onSave={async (next) => {
        try {
          await update.mutateAsync({ id: template.id, ...next })
          toast.success(t.workflows.templateSaved)
        } catch (error) {
          toast.error(roleErrorMessage(error, t.workflows.failed))
        }
      }}
    />
  )
}

function TemplateLists({ onOpen }: { onOpen: (templateId: number) => void }) {
  const t = useT()
  const { entries } = useTemplateEntries()
  const create = useCreateTemplate()
  const [creating, setCreating] = React.useState(false)
  const [previewed, setPreviewed] = React.useState<TemplateEntry | null>(null)
  const newRef = React.useRef<HTMLButtonElement>(null)
  const own = entries.filter(({ start }) => 'templateId' in start)
  const ready = entries.filter(({ start }) => 'template' in start)
  const full = own.length >= TEMPLATES_MAX

  const duplicate = ({ start }: TemplateEntry) => {
    create.mutate('template' in start ? { builtin: start.template } : start, {
      onSuccess: ({ template }) => {
        toast.success(t.workflows.kept(template.name))
        onOpen(template.id)
      },
      onError: (error) => toast.error(roleErrorMessage(error, t.workflows.failed)),
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle id="own-templates-title">{t.workflows.mine}</CardTitle>
          <CardDescription>{t.workflows.mineHint(TEMPLATES_MAX)}</CardDescription>
          <CardAction>
            <Button
              ref={newRef}
              variant="outline"
              size="sm"
              disabled={full}
              onClick={() => {
                setCreating(true)
              }}
            >
              <PlusIcon /> {t.workflows.newTemplate}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {own.length === 0 ? (
            <Empty className="border py-6">
              <EmptyHeader>
                <EmptyTitle className="text-[14px] font-normal text-muted-foreground">
                  {t.workflows.mineEmpty}
                </EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <ItemGroup aria-labelledby="own-templates-title" className="gap-2">
              {own.map((entry) => (
                <OwnItem
                  key={entry.key}
                  entry={entry}
                  canDuplicate={!full && !create.isPending}
                  onOpen={onOpen}
                  onDuplicate={() => {
                    duplicate(entry)
                  }}
                  onDeleted={() => newRef.current?.focus()}
                />
              ))}
            </ItemGroup>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle id="ready-templates-title">{t.workflows.readyMade}</CardTitle>
          <CardDescription>{t.workflows.readyMadeHint}</CardDescription>
        </CardHeader>
        <CardContent>
          <ItemGroup aria-labelledby="ready-templates-title" className="gap-2">
            {ready.map((entry) => (
              <TemplateItem key={entry.key} entry={entry}>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t.workflows.previewOne(entry.name)}
                  onClick={() => {
                    setPreviewed(entry)
                  }}
                >
                  <EyeIcon /> {t.workflows.preview}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={full || create.isPending}
                  aria-label={t.workflows.duplicateOne(entry.name)}
                  onClick={() => {
                    duplicate(entry)
                  }}
                >
                  <CopyIcon /> {t.workflows.duplicate}
                </Button>
              </TemplateItem>
            ))}
          </ItemGroup>
        </CardContent>
      </Card>
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <NewWorkflowForm
            title={t.workflows.newTemplate}
            submitLabel={t.workflows.create}
            onCancel={() => {
              setCreating(false)
            }}
            onSubmit={async (fields) => {
              const { template } = await create.mutateAsync(fields)
              onOpen(template.id)
            }}
          />
        </DialogContent>
      </Dialog>
      <Dialog
        open={previewed !== null}
        onOpenChange={() => {
          setPreviewed(null)
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
          {previewed && (
            <Preview
              entry={previewed}
              canDuplicate={!full && !create.isPending}
              onDuplicate={() => {
                duplicate(previewed)
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function OwnItem({
  entry,
  canDuplicate,
  onOpen,
  onDuplicate,
  onDeleted,
}: {
  entry: TemplateEntry
  canDuplicate: boolean
  onOpen: (templateId: number) => void
  onDuplicate: () => void
  onDeleted: () => void
}) {
  const t = useT()
  const remove = useDeleteTemplate()
  if (!('templateId' in entry.start)) return null
  const { templateId } = entry.start
  return (
    <TemplateItem entry={entry}>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t.workflows.editOne(entry.name)}
        onClick={() => {
          onOpen(templateId)
        }}
      >
        <PencilIcon /> {t.workflows.edit}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        disabled={!canDuplicate}
        aria-label={t.workflows.duplicateOne(entry.name)}
        title={t.workflows.duplicate}
        onClick={onDuplicate}
      >
        <CopyIcon />
      </Button>
      <Popconfirm
        title={t.workflows.templateRemoveTitle(entry.name)}
        description={t.workflows.templateRemoveText}
        confirmLabel={t.workflows.remove}
        cancelLabel={t.workflows.cancel}
        destructive
        align="end"
        onConfirm={async () => {
          try {
            await remove.mutateAsync(templateId)
            toast.success(t.workflows.templateRemoved)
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
          aria-label={t.workflows.removeOne(entry.name)}
        >
          <Trash2Icon />
        </Button>
      </Popconfirm>
    </TemplateItem>
  )
}

/** A ready-made template to look at, in the editor it is changed in once duplicated. */
function Preview({
  entry,
  canDuplicate,
  onDuplicate,
}: {
  entry: TemplateEntry
  canDuplicate: boolean
  onDuplicate: () => void
}) {
  const t = useT()
  const kinds = useWorkflowKinds({
    roles: entry.roles,
    teams: entry.teams,
    tools: NO_TOOLS,
    readOnly: true,
  })
  const graph = React.useMemo(() => toEditorGraph(entry.graph), [entry.graph])
  return (
    <>
      <DialogHeader>
        <DialogTitle>{entry.name}</DialogTitle>
        <DialogDescription>{entry.hint}</DialogDescription>
      </DialogHeader>
      <NodeEditor
        kinds={kinds}
        value={graph}
        readOnly
        runnable={false}
        showIssues={false}
        label={t.workflows.canvas(entry.name)}
        actions={
          <Button size="sm" disabled={!canDuplicate} onClick={onDuplicate}>
            <CopyIcon /> {t.workflows.duplicateToChange}
          </Button>
        }
      />
    </>
  )
}
