// Everything a requirement holds: its measure, where it lives in the code, what the last verdict
// says of it, and what the owner can do with it.
import type { UseQueryResult } from '@tanstack/react-query'

import { toast } from '@/components/ui/sonner'
import { ItemSheet, SheetField } from '@/design/item-sheet'
import { RecordActions } from '@/design/record-actions'
import { RequirementLinks } from '@/design/requirement-links'
import { RequirementVerdict } from '@/design/requirement-verdict'
import { RunStartRefused } from '@/design/run-start-refused'
import { useVerdictRerun } from '@/design/use-verdict-rerun'
import { ListState } from '@/design/view-parts'
import { type Requirement, useDeleteRequirement } from '@/lib/design-records'
import { useT } from '@/lib/locale'
import type { RequirementVerdict as Verdict } from '@/lib/requirement-verdicts'

export function RequirementSheet({
  projectId,
  requirement,
  verdicts,
  runActive,
  onEdit,
  onDelete,
  onDeleted,
  onClose,
  onClosed,
}: {
  projectId: number
  requirement: Requirement | undefined
  /** Null while links and verdicts are off. */
  verdicts: UseQueryResult<Verdict[]> | null
  /** A run of the project waits or runs: nothing can be judged again meanwhile. */
  runActive: boolean
  onEdit: (requirement: Requirement) => void
  /** Before the deletion is asked. */
  onDelete: (requirement: Requirement) => void
  /** Once it is deleted: this sheet may be closed by then, or show another requirement. */
  onDeleted: (requirement: Requirement) => void
  onClose: () => void
  onClosed: (requirement: Requirement) => void
}) {
  const t = useT()
  const remove = useDeleteRequirement(projectId)
  const verdictOf = (item: Requirement) =>
    verdicts?.data?.find((verdict) => verdict.requirementId === item.id)
  const { estimate, failedCheck, refused, rerunOf } = useVerdictRerun(projectId, {
    wanted: requirement !== undefined && verdictOf(requirement)?.stale === true,
    held: runActive,
  })
  return (
    <ItemSheet
      item={requirement}
      title={(item) => item.statement}
      description={(item) =>
        `${t.design.priorities[item.priority]} · ${t.design.categories[item.category]}`
      }
      onClose={onClose}
      onClosed={onClosed}
      footer={(item) => (
        <RecordActions
          name={item.statement}
          deleteText={t.design.deleteRequirementText}
          onEdit={() => {
            onEdit(item)
          }}
          onDelete={async () => {
            onDelete(item)
            await remove.mutateAsync(item.id)
            toast.success(t.design.requirementDeleted)
            onDeleted(item)
          }}
        />
      )}
    >
      {(item) => (
        <>
          {item.measure && <SheetField label={t.design.measure}>{item.measure}</SheetField>}
          {verdicts && (
            <>
              <RequirementLinks projectId={projectId} requirement={item} />
              <ListState query={verdicts} failed={t.requirementVerdicts.verdictsFailed}>
                {() => {
                  const verdict = verdictOf(item)
                  return (
                    verdict && (
                      <RequirementVerdict
                        projectId={projectId}
                        verdict={verdict}
                        title={t.specLayer.verdict}
                        statement={item.statement}
                        rerun={rerunOf(item.id)}
                      />
                    )
                  )
                }}
              </ListState>
            </>
          )}
          {failedCheck && (
            <ListState query={failedCheck} failed={t.requirementVerdicts.estimateFailed}>
              {() => null}
            </ListState>
          )}
          {refused && (
            <RunStartRefused
              error={refused}
              minCapUsd={estimate?.minCapUsd ?? 0}
              failed={t.requirementVerdicts.startFailed}
              capBelowCall={t.requirementVerdicts.capBelowCall}
            />
          )}
        </>
      )}
    </ItemSheet>
  )
}
