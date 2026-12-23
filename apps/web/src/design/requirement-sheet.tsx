// Everything a requirement holds: its measure, where it lives in the code, what the last verdict
// says of it, and what the owner can do with it.
import { toast } from '@/components/ui/sonner'
import { ItemSheet, SheetField } from '@/design/item-sheet'
import { RecordActions } from '@/design/record-actions'
import { RequirementLinks } from '@/design/requirement-links'
import { RequirementVerdict } from '@/design/requirement-verdict'
import { RunStartRefused } from '@/design/run-start-refused'
import { useVerdictRerun } from '@/design/use-verdict-rerun'
import { type Requirement, useDeleteRequirement } from '@/lib/design-records'
import { useT } from '@/lib/locale'
import type { RequirementVerdict as Verdict } from '@/lib/requirement-verdicts'

export function RequirementSheet({
  projectId,
  requirement,
  verdict,
  codeLinks,
  runActive,
  onEdit,
  onDelete,
  onClose,
  onClosed,
}: {
  projectId: number
  requirement: Requirement | undefined
  verdict: Verdict | undefined
  /** Links and verdicts are on. */
  codeLinks: boolean
  /** A run of the project waits or runs: nothing can be judged again meanwhile. */
  runActive: boolean
  onEdit: (requirement: Requirement) => void
  /** Before the deletion is asked. */
  onDelete: (requirement: Requirement) => void
  onClose: () => void
  onClosed: (requirement: Requirement) => void
}) {
  const t = useT()
  const remove = useDeleteRequirement(projectId)
  const { estimate, refused, rerunOf } = useVerdictRerun(projectId, {
    wanted: requirement !== undefined && codeLinks && verdict?.stale === true,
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
            onClose()
          }}
        />
      )}
    >
      {(item) => (
        <>
          {item.measure && <SheetField label={t.design.measure}>{item.measure}</SheetField>}
          {codeLinks && <RequirementLinks projectId={projectId} requirement={item} />}
          {codeLinks && verdict && (
            <RequirementVerdict
              projectId={projectId}
              verdict={verdict}
              title={t.specLayer.verdict}
              statement={item.statement}
              rerun={rerunOf(item.id)}
            />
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
