// Everything a decision holds: why the question came up, the options weighed, what the choice
// costs, what it is linked to; then Edit and Delete or, for one a coding agent proposed, Keep and
// Dismiss.
import type { UseQueryResult } from '@tanstack/react-query'

import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/sonner'
import { DecisionElements, DecisionParts } from '@/design/decision-parts'
import { ItemSheet, SheetField } from '@/design/item-sheet'
import { ProposalActions } from '@/design/proposal-actions'
import { RecordActions } from '@/design/record-actions'
import { ListState } from '@/design/view-parts'
import {
  awaitsReview,
  type Decision,
  type Requirement,
  useDeleteDecision,
} from '@/lib/design-records'
import { useT } from '@/lib/locale'
import type { DiagramList } from '@/lib/project-diagrams'

export function DecisionSheet({
  projectId,
  decision,
  replaces,
  requirements,
  diagrams,
  onEdit,
  onDelete,
  onHandled,
  onClose,
  onClosed,
}: {
  projectId: number
  decision: Decision | undefined
  /** The title of the decision a proposal would replace. */
  replaces: string | undefined
  requirements: UseQueryResult<Requirement[]>
  diagrams: DiagramList
  onEdit: (decision: Decision) => void
  /** Before the deletion, or the dismissal, is asked. */
  onDelete: (decision: Decision) => void
  /**
   * Once it is deleted, dismissed or kept: this sheet may be closed by then, or show another
   * decision.
   */
  onHandled: (decision: Decision) => void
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
          <ProposalActions
            projectId={projectId}
            proposal={item}
            onDismiss={() => {
              onDelete(item)
            }}
            onReviewed={() => {
              onHandled(item)
            }}
          />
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
              onHandled(item)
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
  requirements: UseQueryResult<Requirement[]>
  diagrams: DiagramList
}) {
  const t = useT().design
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
      {decision.requirementIds.length > 0 && (
        <ListState query={requirements} failed={t.requirementsFailed}>
          {(all) => (
            <Linked
              label={t.linkedRequirements}
              rows={all.filter((item) => decision.requirementIds.includes(item.id))}
              text={(item) => item.statement}
            />
          )}
        </ListState>
      )}
      {decision.diagramIds.length > 0 && (
        <ListState query={diagrams} failed={t.diagramsFailed}>
          {(all) => (
            <Linked
              label={t.linkedDiagrams}
              rows={all.filter((item) => decision.diagramIds.includes(item.id))}
              text={(item) => `${item.architecture} / ${item.title}`}
            />
          )}
        </ListState>
      )}
      <DecisionElements elements={decision.elements} />
      <DecisionParts parts={decision.parts} diagrams={diagrams.data ?? []} />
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
