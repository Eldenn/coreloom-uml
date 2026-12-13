// The sheet's dialogs that rewrite views: deleting an element or a relation, and changing an
// element's key, each confirmed only once the dialog lists what it takes or rewrites (read from
// the impact routes when it opens); and the new relation, made without drawing.
import { isModelKey, MODEL_LIMITS, MODEL_RELATION_INTERACTIONS } from '@coreloom-uml/uml'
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
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { useT } from '@/lib/locale'
import {
  type ElementImpact,
  type ModelElement,
  useChangeElementKey,
  useCreateRelation,
  useDeleteElement,
  useDeleteRelation,
  useElementImpact,
  useRelationImpact,
} from '@/lib/model'
import { modelErrorMessage } from '@/model/model-errors'
import {
  createRelationBody,
  EMPTY_RELATION,
  keyTaken,
  NONE,
  relationFormSchema,
  relationName,
} from '@/model/model-form'

type ImpactView = ElementImpact['keyChange']['views'][number]

/** One list of what a write takes or rewrites, under its heading; `empty` when it is empty. */
function ImpactList({
  title,
  empty,
  items,
}: {
  title: string
  empty?: string
  items: readonly { key: string; text: React.ReactNode }[]
}) {
  const id = React.useId()
  if (items.length === 0 && empty === undefined) return null
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h3 id={id} className="m-0 text-[13px] font-medium text-foreground">
        {title}
      </h3>
      {items.length === 0 ? (
        <p className="m-0 text-[13px] text-muted-foreground">{empty}</p>
      ) : (
        <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-[13px]">
          {items.map((item) => (
            <li key={item.key}>{item.text}</li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** While the impact is read, or when it could not be. */
function ImpactState({ pending, failed }: { pending: boolean; failed: boolean }) {
  const t = useT().model
  if (pending)
    return (
      <p className="m-0 flex items-center gap-2 text-[13px] text-muted-foreground" role="status">
        <Spinner /> {t.impactLoading}
      </p>
    )
  if (failed)
    return (
      <p className="m-0 text-[13px] text-destructive" role="alert">
        {t.impactFailed}
      </p>
    )
  return null
}

function viewItems(views: readonly ImpactView[], t: ReturnType<typeof useT>['model']) {
  return views.map((view) => ({
    key: String(view.diagramId),
    text: t.viewRef(view.architectureTitle, view.title),
  }))
}

interface ElementDialogProps {
  projectId: number
  element: Pick<ModelElement, 'id' | 'key' | 'label'>
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Deleting an element: the views it leaves, its relations, the children it frees, its code links. */
export function DeleteElementDialog({
  projectId,
  element,
  open,
  onOpenChange,
  onDeleted,
}: ElementDialogProps & { onDeleted: () => void }) {
  const t = useT().model
  const impact = useElementImpact(projectId, element.id, open)
  const remove = useDeleteElement(projectId)
  const deletion = impact.data?.deletion
  const blocked = deletion?.views.some((view) => !view.removable) ?? false
  const confirm = async () => {
    try {
      const { views } = await remove.mutateAsync(element.id)
      toast.success(t.deleted(element.label, views.length))
      onOpenChange(false)
      onDeleted()
    } catch (error) {
      toast.error(modelErrorMessage(error, t))
    }
  }
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-h-[90vh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{t.deleteTitle(element.label)}</AlertDialogTitle>
          <AlertDialogDescription>{t.deleteIntro}</AlertDialogDescription>
        </AlertDialogHeader>
        <ImpactState pending={impact.isPending} failed={impact.isError} />
        {deletion && (
          <div className="flex flex-col gap-3">
            <ImpactList
              title={t.impactViews}
              empty={t.impactNoView}
              items={deletion.views.map((view) => ({
                key: String(view.diagramId),
                text: (
                  <>
                    {t.viewRef(view.architectureTitle, view.title)}
                    {!view.removable && (
                      <span className="block text-destructive">{t.impactBlocked}</span>
                    )}
                  </>
                ),
              }))}
            />
            <ImpactList
              title={t.impactRelations}
              items={deletion.relations.map((relation) => ({
                key: String(relation.id),
                text: relationName(element.label, relation, t.noLabel),
              }))}
            />
            <ImpactList
              title={t.impactChildren}
              items={deletion.children.map((child) => ({
                key: String(child.id),
                text: `${child.label} (${child.key})`,
              }))}
            />
            <ImpactList
              title={t.impactCodeLinks}
              items={deletion.codeLinks.map((link) => ({
                key: String(link.id),
                text: <code>{link.codeKeyPattern}</code>,
              }))}
            />
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>{t.cancel}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={!deletion || blocked || remove.isPending}
            onClick={(e) => {
              e.preventDefault()
              void confirm()
            }}
          >
            {t.delete}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Changing an element's key: the views the new key is written into, then the new key. */
export function ChangeKeyDialog({
  projectId,
  element,
  takenKeys,
  open,
  onOpenChange,
}: ElementDialogProps & { takenKeys: readonly string[] }) {
  const t = useT().model
  const impact = useElementImpact(projectId, element.id, open)
  const change = useChangeElementKey(projectId)
  const others = takenKeys.filter((key) => key !== element.key)
  const form = useAppForm({
    defaultValues: { key: element.key },
    validators: {
      onSubmit: z.object({
        key: z.string().superRefine((text, context) => {
          const key = text.trim()
          if (key === element.key) context.addIssue({ code: 'custom', message: t.keySame })
          else if (!isModelKey(key)) context.addIssue({ code: 'custom', message: t.keyInvalid })
          else if (keyTaken(key, others)) context.addIssue({ code: 'custom', message: t.keyTaken })
        }),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        const key = value.key.trim()
        await change.mutateAsync({ elementId: element.id, key })
        toast.success(t.keyChanged(key))
        onOpenChange(false)
      } catch (error) {
        toast.error(modelErrorMessage(error, t))
      }
    },
  })
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) form.reset()
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.keyTitle(element.label)}</DialogTitle>
          <DialogDescription>{t.keyIntro}</DialogDescription>
        </DialogHeader>
        <ImpactState pending={impact.isPending} failed={impact.isError} />
        {impact.data && (
          <ImpactList
            title={t.keyViews}
            empty={t.keyNoView}
            items={viewItems(impact.data.keyChange.views, t)}
          />
        )}
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void form.handleSubmit()
          }}
        >
          <form.AppForm>
            <form.AppField name="key">
              {(field) => (
                <field.TextField
                  label={t.newKey}
                  description={t.keyHint}
                  maxCount={MODEL_LIMITS.keyLength}
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </form.AppField>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  onOpenChange(false)
                }}
              >
                {t.cancel}
              </Button>
              <form.SubmitButton disabled={!impact.data}>{t.changeKey}</form.SubmitButton>
            </DialogFooter>
          </form.AppForm>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Deleting a relation: the views it is removed from. */
export function DeleteRelationDialog({
  projectId,
  relationId,
  name,
  onClose,
}: {
  projectId: number
  /** The relation asked about; null while closed. */
  relationId: number | null
  name: string
  onClose: () => void
}) {
  const t = useT().model
  const open = relationId !== null
  const impact = useRelationImpact(projectId, relationId ?? 0, open)
  const remove = useDeleteRelation(projectId)
  const confirm = async () => {
    if (relationId === null) return
    try {
      await remove.mutateAsync(relationId)
      toast.success(t.relationDeleted)
      onClose()
    } catch (error) {
      toast.error(modelErrorMessage(error, t))
    }
  }
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t.deleteRelationTitle}</AlertDialogTitle>
          <AlertDialogDescription>
            {name} — {t.deleteRelationIntro}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ImpactState pending={impact.isPending} failed={impact.isError} />
        {impact.data && (
          <ImpactList
            title={t.impactViews}
            empty={t.impactNoView}
            items={viewItems(impact.data.views, t)}
          />
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>{t.cancel}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={!impact.data || remove.isPending}
            onClick={(e) => {
              e.preventDefault()
              void confirm()
            }}
          >
            {t.delete}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** A relation of the open element to another one, created without drawing it. */
export function NewRelationDialog({
  projectId,
  element,
  elements,
  open,
  onOpenChange,
}: ElementDialogProps & { elements: readonly ModelElement[] }) {
  const t = useT().model
  const create = useCreateRelation(projectId)
  const form = useAppForm({
    defaultValues: EMPTY_RELATION,
    validators: { onSubmit: relationFormSchema(t) },
    onSubmit: async ({ value }) => {
      try {
        await create.mutateAsync(createRelationBody(element.id, value))
        toast.success(t.relationCreated)
        form.reset()
        onOpenChange(false)
      } catch (error) {
        toast.error(modelErrorMessage(error, t))
      }
    },
  })
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) form.reset()
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.newRelation(element.label)}</DialogTitle>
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
            <form.AppField name="direction">
              {(field) => (
                <field.SegmentedField
                  label={t.direction}
                  options={[
                    { value: 'outgoing', label: t.fromThis },
                    { value: 'incoming', label: t.toThis },
                  ]}
                />
              )}
            </form.AppField>
            <form.AppField name="other">
              {(field) => (
                <field.ComboboxField
                  label={t.other}
                  placeholder={t.otherPlaceholder}
                  searchPlaceholder={t.otherSearch}
                  emptyText={t.noMatch}
                  options={elements
                    .filter((other) => other.id !== element.id)
                    .map((other) => ({
                      value: String(other.id),
                      label: `${other.label} (${other.key})`,
                      keywords: [other.key, t.kinds[other.kind]],
                    }))}
                />
              )}
            </form.AppField>
            <form.AppField name="label">
              {(field) => (
                <field.TextField
                  label={t.relationLabel}
                  description={t.relationLabelHint}
                  maxCount={MODEL_LIMITS.relationLabelLength}
                  autoComplete="off"
                />
              )}
            </form.AppField>
            <div className="grid gap-4 sm:grid-cols-2">
              <form.AppField name="technology">
                {(field) => <field.TextField label={t.technology} autoComplete="off" />}
              </form.AppField>
              <form.AppField name="interaction">
                {(field) => (
                  <field.SelectField
                    label={t.interaction}
                    options={[
                      { value: NONE, label: t.notSet },
                      ...MODEL_RELATION_INTERACTIONS.map((value) => ({
                        value,
                        label: t.interactions[value],
                      })),
                    ]}
                  />
                )}
              </form.AppField>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  onOpenChange(false)
                }}
              >
                {t.cancel}
              </Button>
              <form.SubmitButton>{t.addRelation}</form.SubmitButton>
            </DialogFooter>
          </form.AppForm>
        </form>
      </DialogContent>
    </Dialog>
  )
}
