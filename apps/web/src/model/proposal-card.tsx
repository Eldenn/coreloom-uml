// One architecture proposal as coreloom-ui's ChangeProposalCard shows it: each operation with its
// before → after (FieldDiff), the view a view operation changes (small, the element marked), the
// views a deprecation leaves as they are, and the owner's gestures (Accept, Refuse, Edit through
// the app's form, "Refuse the rest"). Never an "accept all".
//
// Every text a source sent reaches the card as a plain string (`cardOperation`), which it renders
// as text: never HTML, never Markdown.
import { applyViewChange, type UmlSpec } from '@coreloom-uml/uml'
import { Link } from '@tanstack/react-router'
import * as React from 'react'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import { type ChangeOperation, ChangeProposalCard } from '@/components/ui/change-proposal-card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FieldDiff } from '@/components/ui/field-diff'
import { useAppForm } from '@/components/ui/form'
import { toast } from '@/components/ui/sonner'
import { UmlDiagram } from '@/components/ui/uml-diagram'
import { proposalErrorMessage } from '@/lib/architecture-proposal-errors'
import {
  authorLine,
  cardOperation,
  decisionShown,
  EDIT_LIMITS,
  editableTexts,
  editBody,
  editValues,
  type ElementName,
  itemFields,
  modelBefore,
  type Proposal,
  type ProposalItem,
  useAcceptProposalItem,
  useEditProposalItem,
  useRejectProposalItem,
  useRejectRest,
} from '@/lib/architecture-proposals'
import { useT } from '@/lib/locale'
import { useElementSheet } from '@/lib/model'
import type { ProjectDiagram } from '@/lib/project-diagrams'
import { type Decision, decisionPlan, refusalDecides } from '@/lib/proposal-decisions'
import { ShownWaiters } from '@/lib/shown-waiters'
import type { ReviewReads } from '@/model/use-review-reads'

/** How long a decision waits for its card to render the outcome before it settles anyway. */
const SHOWN_WAIT_MS = 3_000

/**
 * `shown(until)` resolves once this component has rendered (and its children committed) a
 * proposal for which `until` holds, or after `SHOWN_WAIT_MS`. Fed from an effect: by then the
 * card below has the new operations in its props, so its own focus effect, run when the handler's
 * promise resolves, reads the decision.
 */
function useWhenRendered(proposal: Proposal) {
  const [waiters] = React.useState(() => new ShownWaiters(proposal, SHOWN_WAIT_MS))
  React.useEffect(() => {
    waiters.shown(proposal)
  }, [waiters, proposal])
  // A card taken off screen (its proposal gone, the page left) never keeps a handler waiting.
  React.useEffect(() => {
    waiters.attach()
    return () => {
      waiters.detach()
    }
  }, [waiters])
  return React.useCallback(
    (until: (proposal: Proposal) => boolean) => waiters.wait(until),
    [waiters],
  )
}

/**
 * One proposal to review: Accept, Refuse and Edit on each pending operation, one at a time;
 * "Refuse the rest" with `refuseRest`; only the operations `only` keeps when given (an element's
 * sheet). `onDecide` is told before each decision is sent, with the operations it decides, so the
 * screen keeps them (and the card) shown once decided: the card then moves focus and says what
 * happened itself.
 */
export function ReviewCard({
  projectId,
  proposal,
  reads,
  refuseRest = false,
  only,
  onDecide,
}: {
  projectId: number
  proposal: Proposal
  reads: ReviewReads
  refuseRest?: boolean
  only?: (item: ProposalItem) => boolean
  onDecide?: (proposalId: number, itemIds: readonly number[]) => void
}) {
  const messages = useT()
  const t = messages.proposals
  const accept = useAcceptProposalItem(projectId)
  const reject = useRejectProposalItem(projectId)
  const rejectRest = useRejectRest(projectId)
  const [editing, setEditing] = React.useState<ProposalItem | null>(null)
  const shown = useWhenRendered(proposal)
  const context = reads.context(proposal)
  const items = only ? proposal.items.filter(only) : proposal.items

  /**
   * Runs a decision and resolves only once this card renders its outcome: the card settles focus
   * when the promise resolves, and a button that goes away after that would drop focus on the page.
   * The answer is written into the queries before the mutation resolves (`useAfterDecision`), but
   * their observers tell React later; so this waits for the render that shows the operations the
   * API surely decided (`decisionPlan`), at most `SHOWN_WAIT_MS`. A refusal that stores a status
   * (`refusalDecides`) waits the same way for the proposal read again; any other refusal changes
   * nothing shown and is said at once. The card announces that it failed.
   */
  const run = async (decision: Decision, gesture: () => Promise<unknown>) => {
    const plan = decisionPlan(decision, proposal.items)
    onDecide?.(proposal.id, plan.keep)
    const decided = (now: Proposal) => decisionShown(now, plan.waitFor)
    try {
      await gesture()
      await shown(decided)
    } catch (error) {
      if (refusalDecides(error)) await shown(decided)
      toast.error(proposalErrorMessage(error, t, messages.model))
      throw error
    }
  }

  const operations: ChangeOperation[] = items.map((item) => ({
    ...cardOperation(item, context),
    diff: <OperationDiff item={item} name={context.name} />,
    ...(item.status === 'pending'
      ? {
          preview: (
            <OperationPreview projectId={projectId} item={item} proposal={proposal} reads={reads} />
          ),
        }
      : {}),
  }))

  return (
    <>
      <ChangeProposalCard
        author={authorLine(proposal, t)}
        date={proposal.createdAt}
        summary={proposal.summary}
        operations={operations}
        onAccept={(operation) =>
          run({ kind: 'accept', itemId: Number(operation.id) }, () =>
            accept.mutateAsync(Number(operation.id)),
          )
        }
        onRefuse={(operation) =>
          run({ kind: 'refuse', itemId: Number(operation.id) }, () =>
            reject.mutateAsync(Number(operation.id)),
          )
        }
        onEdit={(operation) => {
          setEditing(proposal.items.find((item) => String(item.id) === operation.id) ?? null)
        }}
        {...(refuseRest
          ? {
              onRefuseRest: () => run({ kind: 'rest' }, () => rejectRest.mutateAsync(proposal.id)),
            }
          : {})}
      />
      <EditDialog
        projectId={projectId}
        item={editing}
        onClose={() => {
          setEditing(null)
        }}
      />
    </>
  )
}

/**
 * What an operation changes, field by field, each element named as the rest of the card names it
 * (`name`, its label); nothing for an operation that changes none.
 */
export function OperationDiff({ item, name }: { item: ProposalItem; name: ElementName }) {
  const messages = useT()
  const fields = itemFields(item, name, messages.model, messages.proposals)
  return fields.length === 0 ? null : <FieldDiff fields={fields} />
}

/** A view operation's view, small; the views a deprecation leaves drawing the element. */
function OperationPreview({
  projectId,
  item,
  proposal,
  reads,
}: {
  projectId: number
  item: ProposalItem
  proposal: Proposal
  reads: ReviewReads
}) {
  const { change } = item
  if (change.op === 'deprecate_element' && item.elementId !== null)
    return <DeprecationViews projectId={projectId} elementId={item.elementId} />
  if (change.op !== 'add_to_view' && change.op !== 'remove_from_view') return null
  return (
    <ViewPreview
      diagram={reads.diagrams.get(change.viewId)}
      viewTitle={reads.context(proposal).viewTitle(change.viewId)}
      elementKey={change.key}
      added={change.op === 'add_to_view'}
      after={(view) =>
        change.op === 'add_to_view'
          ? applyViewChange(view, change, modelBefore(reads.model, item, proposal.items))
          : view
      }
    />
  )
}

/** The view to draw, or null when it cannot be read (gone, or the change does not apply). */
function previewOf(
  diagram: ProjectDiagram | undefined,
  after: (view: UmlSpec) => UmlSpec,
): UmlSpec | null {
  if (!diagram?.content) return null
  try {
    return after(diagram.content)
  } catch {
    return null
  }
}

/**
 * The view as the operation leaves it, small, the element marked: an `add_to_view` shows the view
 * after it (worked out in the browser with `applyViewChange`), a `remove_from_view` the view as it
 * is, with the box that goes.
 */
function ViewPreview({
  diagram,
  viewTitle,
  elementKey,
  added,
  after,
}: {
  diagram: ProjectDiagram | undefined
  viewTitle: string
  elementKey: string
  added: boolean
  after: (view: UmlSpec) => UmlSpec
}) {
  const t = useT().proposals
  const shown = previewOf(diagram, after)
  if (!shown)
    return <p className="m-0 text-[13px] text-muted-foreground">{t.preview.unavailable}</p>
  return (
    <div className="overflow-hidden rounded-md border border-border">
      <UmlDiagram
        diagram={shown}
        preview
        label={t.preview.label(viewTitle)}
        height={220}
        annotations={[
          {
            element: elementKey,
            status: added ? 'ok' : 'error',
            label: added ? t.preview.added : t.preview.removed,
          },
        ]}
      />
    </div>
  )
}

/** The views that still draw an element, which a deprecation leaves as they are. */
function DeprecationViews({ projectId, elementId }: { projectId: number; elementId: number }) {
  const messages = useT()
  const t = messages.proposals.deprecation
  const sheet = useElementSheet(projectId, elementId)
  if (!sheet.data) return null
  const { appearances, appearanceCount } = sheet.data
  return (
    <div className="flex flex-col gap-1">
      <p className="m-0 text-[13px] font-medium text-foreground">{t.views}</p>
      <p className="m-0 text-[12.5px] text-muted-foreground">{t.viewsHint}</p>
      {appearances.length === 0 ? (
        <p className="m-0 text-[13px] text-muted-foreground">{t.none}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
          {appearances.map((view) => (
            <li key={view.diagramId}>
              <Link
                to="/architectures/$id"
                params={{ id: view.architectureId }}
                search={{ diagram: view.diagramId }}
                className="rounded-sm text-primary-text underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring"
              >
                {messages.model.viewRef(view.architectureTitle, view.title)}
              </Link>
            </li>
          ))}
          {appearanceCount > appearances.length && (
            <li className="text-muted-foreground">
              {t.more(appearanceCount - appearances.length)}
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

/** The free texts of a pending operation, edited through the app's form; what it does stays. */
function EditDialog({
  projectId,
  item,
  onClose,
}: {
  projectId: number
  item: ProposalItem | null
  onClose: () => void
}) {
  const t = useT().proposals
  return (
    <Dialog
      open={item !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.edit.title}</DialogTitle>
          <DialogDescription>{t.edit.description}</DialogDescription>
        </DialogHeader>
        {item && <EditForm key={item.id} projectId={projectId} item={item} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function EditForm({
  projectId,
  item,
  onDone,
}: {
  projectId: number
  item: ProposalItem
  onDone: () => void
}) {
  const messages = useT()
  const t = messages.proposals
  const tm = messages.model
  const edit = useEditProposalItem(projectId)
  const fields = editableTexts(item.change)
  const text = (max: number) =>
    z.string().refine((value) => value.trim().length <= max, t.edit.tooLong)
  const form = useAppForm({
    defaultValues: editValues(item.change),
    validators: {
      onSubmit: z.object({
        label: fields.includes('label')
          ? text(EDIT_LIMITS.label).refine((value) => value.trim() !== '', t.edit.labelRequired)
          : z.string(),
        description: text(EDIT_LIMITS.description),
        technology: text(EDIT_LIMITS.technology),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await edit.mutateAsync({ itemId: item.id, body: editBody(item.change, value) })
        toast.success(t.edit.saved)
        onDone()
      } catch (error) {
        toast.error(proposalErrorMessage(error, t, tm))
      }
    },
  })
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
        {fields.includes('label') && (
          <form.AppField name="label">
            {(field) => (
              <field.TextField label={tm.label} maxCount={EDIT_LIMITS.label} autoComplete="off" />
            )}
          </form.AppField>
        )}
        {fields.includes('description') && (
          <form.AppField name="description">
            {(field) => (
              <field.TextareaField label={tm.description} maxCount={EDIT_LIMITS.description} />
            )}
          </form.AppField>
        )}
        {fields.includes('technology') && (
          <form.AppField name="technology">
            {(field) => (
              <field.TextField
                label={tm.technology}
                maxCount={EDIT_LIMITS.technology}
                autoComplete="off"
              />
            )}
          </form.AppField>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onDone}>
            {t.edit.cancel}
          </Button>
          <form.SubmitButton>{t.edit.save}</form.SubmitButton>
        </div>
      </form.AppForm>
    </form>
  )
}
