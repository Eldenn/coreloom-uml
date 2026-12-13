// A generated view of a system (its context or its containers): drawn in the browser from the
// project's model by `generatedView`, laid out by the drawing's own automatic layout, read only and
// never stored; "Save as a view" makes it a view of a linked architecture of the project.
import { useNavigate } from '@tanstack/react-router'
import { BoxesIcon, NetworkIcon } from 'lucide-react'
import * as React from 'react'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useAppForm } from '@/components/ui/form'
import { toast } from '@/components/ui/sonner'
import { UmlDiagram } from '@/components/ui/uml-diagram'
import { useArchitectures } from '@/lib/architectures'
import { useT } from '@/lib/locale'
import { useProjectModel, useSaveGeneratedView } from '@/lib/model'
import {
  type GeneratedKind,
  generatedOf,
  generatedTitle,
  type GeneratedView,
} from '@/model/generated-views'
import { modelErrorMessage } from '@/model/model-errors'

/** Which generated view to show: a system's context or containers. */
export interface GeneratedTarget {
  kind: GeneratedKind
  systemKey: string
}

/** The API's bound on a view's title (`DIAGRAM_TITLE_MAX_LENGTH`). */
const VIEW_TITLE_MAX = 120

export function GeneratedViewDialog({
  projectId,
  target,
  onClose,
}: {
  projectId: number
  /** null while closed. */
  target: GeneratedTarget | null
  onClose: () => void
}) {
  const t = useT().model.generated
  const model = useProjectModel(projectId)
  const view = target && model.data ? generatedOf(model.data, target.kind, target.systemKey) : null
  const title = view ? generatedTitle(view, t) : ''
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        {view?.diagram ? (
          <>
            <UmlDiagram diagram={view.diagram} label={title} height="min(60vh, 560px)" />
            <SaveGeneratedForm
              // Another generated view (another title) starts the form again.
              key={title}
              projectId={projectId}
              view={{ ...view, diagram: view.diagram }}
              title={title}
              onSaved={onClose}
            />
          </>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">{t.empty}</p>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** "Save as a view": a linked architecture of the project, and the new view's title. */
function SaveGeneratedForm({
  projectId,
  view,
  title,
  onSaved,
}: {
  projectId: number
  view: GeneratedView & { diagram: NonNullable<GeneratedView['diagram']> }
  title: string
  onSaved: () => void
}) {
  const all = useT()
  const t = all.model.generated
  const navigate = useNavigate()
  const architectures = useArchitectures(projectId, '')
  const linked = (architectures.data?.data ?? []).filter((architecture) => architecture.modelLinked)
  const save = useSaveGeneratedView(projectId)
  const form = useAppForm({
    defaultValues: { architecture: linked.at(0) ? String(linked.at(0)?.id) : '', title },
    validators: {
      onSubmit: z.object({
        architecture: z.string().min(1, t.noLinkedArchitecture),
        title: z.string().trim().min(1, all.model.labelRequired),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        const architectureId = Number(value.architecture)
        const title = value.title.trim()
        const { diagram } = await save.mutateAsync({
          architectureId,
          title,
          // The content's own title is the generator's English one: the title typed wins.
          diagram: { ...view.diagram, title },
        })
        toast.success(t.saved(diagram.title), {
          action: {
            label: t.openSaved,
            onClick: () =>
              void navigate({
                to: '/architectures/$id',
                params: { id: architectureId },
                search: { diagram: diagram.id },
              }),
          },
        })
        onSaved()
      } catch (error) {
        toast.error(modelErrorMessage(error, all.model))
      }
    },
  })
  if (architectures.isSuccess && linked.length === 0)
    return <p className="m-0 text-sm text-muted-foreground">{t.noLinkedArchitecture}</p>
  return (
    <form
      noValidate
      aria-label={t.save}
      className="flex flex-col gap-3 border-t pt-4"
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
    >
      <p className="m-0 text-[13px] text-muted-foreground">{t.saveIntro}</p>
      <form.AppForm>
        <div className="grid gap-3 sm:grid-cols-2">
          <form.AppField name="architecture">
            {(field) => (
              <field.SelectField
                label={t.architecture}
                description={t.architectureHint}
                options={linked.map((architecture) => ({
                  value: String(architecture.id),
                  label: architecture.title,
                }))}
              />
            )}
          </form.AppField>
          <form.AppField name="title">
            {(field) => <field.TextField label={t.title} maxCount={VIEW_TITLE_MAX} />}
          </form.AppField>
        </div>
        <div className="flex justify-end">
          <form.SubmitButton>{t.save}</form.SubmitButton>
        </div>
      </form.AppForm>
    </form>
  )
}

/** On a system's sheet: open its generated context or containers. */
export function GeneratedViewsSection({
  projectId,
  system,
}: {
  projectId: number
  system: { key: string; label: string }
}) {
  const t = useT().model.generated
  const [target, setTarget] = React.useState<GeneratedTarget | null>(null)
  const id = React.useId()
  const open = (kind: GeneratedKind) => {
    setTarget({ kind, systemKey: system.key })
  }
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3 id={id} className="m-0 text-[15px] font-semibold text-foreground">
          {t.section}
        </h3>
        <p className="m-0 text-[13px] text-muted-foreground">{t.sectionHint}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => open('context')}>
          <NetworkIcon /> {t.context(system.label)}
        </Button>
        <Button variant="outline" size="sm" onClick={() => open('container')}>
          <BoxesIcon /> {t.containers(system.label)}
        </Button>
      </div>
      <GeneratedViewDialog projectId={projectId} target={target} onClose={() => setTarget(null)} />
    </section>
  )
}
