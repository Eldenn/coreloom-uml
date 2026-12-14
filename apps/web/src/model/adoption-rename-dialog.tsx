// The rename of an id in ONE view of an unlinked architecture, from the "Bring existing views in"
// panel: a collision's reading, or a box whose id can't be a model key. The new id starts from a
// free suggestion; the API checks it against the view.
import { isModelKey, MODEL_LIMITS } from '@coreloom-uml/uml'
import * as React from 'react'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useAppForm } from '@/components/ui/form'
import { useT } from '@/lib/locale'
import type { AdoptionView } from '@/model/adoption'

/** What is renamed: the id as the view draws it, in that view, and the id suggested. */
export interface RenameTarget {
  id: string
  view: AdoptionView
  suggestion: string
}

export function AdoptionRenameDialog({
  target,
  onClose,
  onRename,
  onRenamed,
}: {
  /** null while closed. */
  target: RenameTarget | null
  onClose: () => void
  /** Renames; resolves true once done (the dialog then closes). */
  onRename: (target: RenameTarget, to: string) => Promise<boolean>
  /** Once the dialog has closed on a rename: the button that opened it went with the item. */
  onRenamed: () => void
}) {
  const t = useT().model
  const renamed = React.useRef(false)
  const form = useAppForm({
    defaultValues: { to: target?.suggestion ?? '' },
    validators: {
      onSubmit: z.object({
        to: z
          .string()
          .refine((text) => isModelKey(text.trim()), t.keyInvalid)
          .refine((text) => text.trim() !== target?.id, t.keySame),
      }),
    },
    onSubmit: async ({ value }) => {
      if (target && (await onRename(target, value.to.trim()))) {
        renamed.current = true
        onClose()
      }
    },
  })
  const viewName = target ? t.viewRef(target.view.architectureTitle, target.view.title) : ''
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        // Each opening starts from the suggestion for that id.
        onOpenAutoFocus={() => {
          form.reset({ to: target?.suggestion ?? '' })
        }}
        onCloseAutoFocus={(e) => {
          if (!renamed.current) return
          renamed.current = false
          e.preventDefault()
          onRenamed()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t.adoption.renameTitle(target?.id ?? '')}</DialogTitle>
          <DialogDescription>{t.adoption.renameIntro(viewName)}</DialogDescription>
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
            <form.AppField name="to">
              {(field) => (
                <field.TextField
                  label={t.adoption.renameTo}
                  description={t.keyHint}
                  maxCount={MODEL_LIMITS.keyLength}
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </form.AppField>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t.cancel}
              </Button>
              <form.SubmitButton>{t.adoption.rename}</form.SubmitButton>
            </DialogFooter>
          </form.AppForm>
        </form>
      </DialogContent>
    </Dialog>
  )
}
