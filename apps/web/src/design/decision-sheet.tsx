// Everything a decision holds: why the question came up, the options weighed, what the choice
// costs, what it is linked to; then Edit and Delete or, for one a coding agent proposed, Keep and
// Dismiss.
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/sonner'
import { DecisionElements, DecisionParts } from '@/design/decision-parts'
import { ItemSheet, SheetField } from '@/design/item-sheet'
import { ProposalActions } from '@/design/proposal-actions'
import { RecordActions } from '@/design/record-actions'
import {
  awaitsReview,
  type Decision,
  type Requirement,
  useDeleteDecision,
} from '@/lib/design-records'
import { useT } from '@/lib/locale'
import type { ProjectDiagram } from '@/lib/project-diagrams'

export function DecisionSheet({
  projectId,
  decision,
  replaces,
  requirements,
  diagrams,
  onEdit,
  onDelete,
  onClose,
  onClosed,
}: {
  projectId: number
  decision: Decision | undefined
  /** The title of the decision a proposal would replace. */
  replaces: string | undefined
  requirements: readonly Requirement[]
  diagrams: readonly ProjectDiagram[]
  onEdit: (decision: Decision) => void
  /** Before the decision leaves its place: deleted, dismissed or kept. */
  onDelete: (decision: Decision) => void
  onClose: () => void
  onClosed: (decision: Decision) => void
}) {
  const t = useT().design
  const remove = useDeleteDecision(projectId)
  return (
    <ItemSheet
      item={decision}
      title={(item) => item.title}
      description={(item) => (awaitsReview(item) ? t.fromAgent : t.statuses[item.status])}
      onClose={onClose}
      onClosed={onClosed}
      footer={(item) =>
        awaitsReview(item) ? (
          <ProposalActions projectId={projectId} proposal={item} onReviewed={onClose} />
        ) : (
          <RecordActions
            name={item.title}
            deleteText={t.deleteDecisionText}
            onEdit={() => {
              onEdit(item)
            }}
            onDelete={async () => {
              onDelete(item)
              await remove.mutateAsync(item.id)
              toast.success(t.decisionDeleted)
              onClose()
            }}
          />
        )
      }
    >
      {(item) => (
        <DecisionDetails
          decision={item}
          replaces={replaces}
          requirements={requirements}
          diagrams={diagrams}
        />
      )}
    </ItemSheet>
  )
}

function DecisionDetails({
  decision,
  replaces,
  requirements,
  diagrams,
}: {
  decision: Decision
  replaces: string | undefined
  requirements: readonly Requirement[]
  diagrams: readonly ProjectDiagram[]
}) {
  const t = useT().design
  const served = requirements.filter((item) => decision.requirementIds.includes(item.id))
  const shaped = diagrams.filter((item) => decision.diagramIds.includes(item.id))
  return (
    <>
      {replaces !== undefined && (
        <p className="m-0 text-[14px] text-foreground">{t.wouldReplace(replaces)}</p>
      )}
      {decision.context && <SheetField label={t.context}>{decision.context}</SheetField>}
      <SheetField label={t.options}>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {decision.options.map((option) => (
            <li key={option.name} className="flex flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2">
                {option.name}
                {option.name === decision.chosen && (
                  <Badge variant="success">{t.chosenOption}</Badge>
                )}
              </span>
              {option.pros && <OptionText label={t.pros} text={option.pros} />}
              {option.cons && <OptionText label={t.cons} text={option.cons} />}
            </li>
          ))}
        </ul>
        {decision.chosen === null && (
          <p className="m-0 mt-2 text-[13px] text-muted-foreground">{t.notChosen}</p>
        )}
      </SheetField>
      {decision.consequences && (
        <SheetField label={t.consequences}>{decision.consequences}</SheetField>
      )}
      <Linked label={t.linkedRequirements} rows={served} text={(item) => item.statement} />
      <Linked
        label={t.linkedDiagrams}
        rows={shaped}
        text={(item) => `${item.architecture} / ${item.title}`}
      />
      <DecisionElements elements={decision.elements} />
      <DecisionParts parts={decision.parts} diagrams={diagrams} />
    </>
  )
}

function OptionText({ label, text }: { label: string; text: string }) {
  return (
    <span className="text-[13px] text-fg-secondary">
      <span className="text-muted-foreground">{label}</span> · {text}
    </span>
  )
}

function Linked<T extends { id: number }>({
  label,
  rows,
  text,
}: {
  label: string
  rows: readonly T[]
  text: (row: T) => string
}) {
  if (rows.length === 0) return null
  return (
    <SheetField label={label}>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {rows.map((row) => (
          <li key={row.id}>{text(row)}</li>
        ))}
      </ul>
    </SheetField>
  )
}
