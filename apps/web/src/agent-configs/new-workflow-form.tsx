// The first step of a workflow, or of a template, drawn from nothing: its name and when to use it.
// It then opens with a start and an end.
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAppForm } from '@/components/ui/form'
import { toast } from '@/components/ui/sonner'
import { roleErrorMessage } from '@/lib/agent-roles'
import type { TemplateFields } from '@/lib/agent-workflows'
import { useT } from '@/lib/locale'
import {
  EMPTY_GRAPH,
  WORKFLOW_DESCRIPTION_MAX_LENGTH,
  WORKFLOW_NAME_MAX_LENGTH,
  workflowSlug,
} from '@/lib/workflow-graph'

/** The content of a dialog; `onSubmit` creates it, what it throws is shown. */
export function NewWorkflowForm({
  title,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  title: string
  submitLabel: string
  onSubmit: (fields: TemplateFields) => Promise<void>
  onCancel: () => void
}) {
  const t = useT()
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
      try {
        await onSubmit({
          name: value.name.trim(),
          // One line only: it goes in a skill's header.
          description: value.description.trim().replace(/\s+/g, ' '),
          graph: EMPTY_GRAPH,
        })
      } catch (error) {
        toast.error(roleErrorMessage(error, t.workflows.failed))
      }
    },
  })
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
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
            <form.SubmitButton>{submitLabel}</form.SubmitButton>
          </DialogFooter>
        </form.AppForm>
      </form>
    </>
  )
}
