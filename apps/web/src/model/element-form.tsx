// The form of an element of the model: its attributes, edited on its sheet, or a new element's
// (with its kind and its key) created without drawing it.
import {
  MODEL_ELEMENT_KIND_LIST,
  MODEL_ELEMENT_KINDS,
  MODEL_ELEMENT_SHAPES,
  MODEL_ELEMENT_STATUSES,
  MODEL_LIMITS,
  type ModelElementKind,
} from '@coreloom-uml/uml'

import { Button } from '@/components/ui/button'
import { useAppForm } from '@/components/ui/form'
import { toast } from '@/components/ui/sonner'
import { useT } from '@/lib/locale'
import { type ModelElement, useCreateElement, useUpdateElement } from '@/lib/model'
import { modelErrorMessage } from '@/model/model-errors'
import {
  createElementBody,
  elementFormSchema,
  type ElementValues,
  elementValues,
  NONE,
  suggestKey,
  updateElementBody,
} from '@/model/model-form'
import { parentCandidates } from '@/model/model-tree'

interface ElementFormProps {
  projectId: number
  /** Every element of the model: the parents offered, the keys taken. */
  elements: readonly ModelElement[]
  /** The element to change; a new one when absent. */
  element?: ModelElement
  /** After a save: the element as the API answered it. */
  onDone: (element: ModelElement) => void
  onCancel?: () => void
}

type ModelText = ReturnType<typeof useT>['model']

/** The parents an element of that kind may take, or null for a kind that takes none. */
function parentOptions(
  elements: readonly ModelElement[],
  kind: ModelElementKind,
  self: number | undefined,
  t: ModelText,
) {
  const parentKinds = MODEL_ELEMENT_KINDS[kind].parentKinds
  if (parentKinds.length === 0) return null
  return [
    { value: NONE, label: t.noParent },
    ...parentCandidates(elements, parentKinds, self).map((candidate) => ({
      value: String(candidate.id),
      label: `${candidate.label} (${candidate.key})`,
    })),
  ]
}

const kindOptions = (t: ModelText) =>
  MODEL_ELEMENT_KIND_LIST.map((value) => ({ value, label: t.kinds[value] }))

const statusOptions = (t: ModelText) =>
  MODEL_ELEMENT_STATUSES.map((value) => ({ value, label: t.statuses[value] }))

/** The default box first (no shape stored), then the others. */
const shapeOptions = (t: ModelText) => [
  { value: NONE, label: t.defaultShape },
  ...MODEL_ELEMENT_SHAPES.filter((shape) => shape !== 'box').map((value) => ({
    value,
    label: t.shapes[value],
  })),
]

/** Creates the element, or saves the one given; says so either way. */
function useSaveElement(
  projectId: number,
  element: ModelElement | undefined,
  takenKeys: readonly string[],
  onDone: (element: ModelElement) => void,
) {
  const t = useT().model
  const create = useCreateElement(projectId)
  const update = useUpdateElement(projectId)
  return async (value: ElementValues) => {
    try {
      const saved = element
        ? await update.mutateAsync({ elementId: element.id, body: updateElementBody(value) })
        : await create.mutateAsync(createElementBody(value, takenKeys))
      toast.success(element ? t.saved : t.created(saved.element.label))
      onDone(saved.element)
    } catch (error) {
      toast.error(modelErrorMessage(error, t))
    }
  }
}

export function ElementForm({ projectId, elements, element, onDone, onCancel }: ElementFormProps) {
  const t = useT().model
  const takenKeys = elements.map((e) => e.key)
  const save = useSaveElement(projectId, element, takenKeys, onDone)
  const form = useAppForm({
    defaultValues: elementValues(element),
    validators: { onSubmit: elementFormSchema(t, element ? undefined : takenKeys) },
    onSubmit: ({ value }) => save(value),
  })

  const parentField = (kind: ModelElementKind) => {
    const options = parentOptions(elements, kind, element?.id, t)
    if (options === null) return null
    const hint = kind === 'container' || kind === 'component' ? t.parentHints[kind] : undefined
    return (
      <form.AppField name="parent">
        {(field) => <field.SelectField label={t.parent} description={hint} options={options} />}
      </form.AppField>
    )
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.AppForm>
        <form.AppField name="label">
          {(field) => (
            <field.TextField
              label={t.label}
              maxCount={MODEL_LIMITS.labelLength}
              autoComplete="off"
            />
          )}
        </form.AppField>
        {!element && (
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField
              name="kind"
              listeners={{
                // A parent of the old kind would be refused.
                onChange: () => {
                  form.setFieldValue('parent', NONE)
                },
              }}
            >
              {(field) => <field.SelectField label={t.kind} options={kindOptions(t)} />}
            </form.AppField>
            <form.Subscribe selector={(state) => state.values.label}>
              {(label) => {
                const suggested = suggestKey(label, takenKeys)
                return (
                  <form.AppField name="key">
                    {(field) => (
                      <field.TextField
                        label={t.key}
                        description={suggested ? t.keySuggested(suggested) : t.keyHint}
                        autoComplete="off"
                        spellCheck={false}
                      />
                    )}
                  </form.AppField>
                )
              }}
            </form.Subscribe>
          </div>
        )}
        <form.Subscribe selector={(state) => state.values.kind}>
          {(kind) => parentField(kind)}
        </form.Subscribe>
        <form.AppField name="description">
          {(field) => (
            <field.TextareaField label={t.description} maxCount={MODEL_LIMITS.descriptionLength} />
          )}
        </form.AppField>
        <div className="grid gap-4 sm:grid-cols-2">
          <form.AppField name="technology">
            {(field) => <field.TextField label={t.technology} autoComplete="off" />}
          </form.AppField>
          <form.AppField name="status">
            {(field) => <field.SelectField label={t.status} options={statusOptions(t)} />}
          </form.AppField>
          <form.AppField name="shape">
            {(field) => <field.SelectField label={t.shape} options={shapeOptions(t)} />}
          </form.AppField>
          <form.AppField name="owner">
            {(field) => (
              <field.TextField label={t.owner} description={t.ownerHint} autoComplete="off" />
            )}
          </form.AppField>
        </div>
        <form.AppField name="external">
          {(field) => <field.SwitchField label={t.externalField} description={t.externalHint} />}
        </form.AppField>
        <form.AppField name="tags">
          {(field) => <field.TagsField label={t.tags} maxTags={MODEL_LIMITS.tags} />}
        </form.AppField>
        <form.AppField name="links">
          {(field) => (
            <field.KeyValueField
              label={t.links}
              keyPlaceholder={t.linkLabel}
              valuePlaceholder={t.linkUrl}
              addLabel={t.addLink}
            />
          )}
        </form.AppField>
        <div className="flex flex-wrap justify-end gap-2">
          {onCancel && (
            <Button type="button" variant="outline" onClick={onCancel}>
              {t.cancel}
            </Button>
          )}
          <form.SubmitButton>{element ? t.save : t.create}</form.SubmitButton>
        </div>
      </form.AppForm>
    </form>
  )
}
