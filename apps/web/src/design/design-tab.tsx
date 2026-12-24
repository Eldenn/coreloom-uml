// A project's Design tab (behind the `design-records` flag): what its architecture has to hold,
// the decisions taken to hold it, the rules found in its code and what a review says of them, each
// in its own view. The assistant reads the requirements and decisions before it draws.
import type { UseQueryResult } from '@tanstack/react-query'
import * as React from 'react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DecisionsView } from '@/design/decisions-view'
import { DeprecatedCallsNotice } from '@/design/deprecated-calls-notice'
import { DecisionForm, RequirementForm } from '@/design/design-forms'
import { DesignNav } from '@/design/design-nav'
import { RequirementsView } from '@/design/requirements-view'
import { ReviewView } from '@/design/review-view'
import { RulesView } from '@/design/rules-view'
import { isActiveRun, useAiRuns } from '@/lib/ai-runs'
import { useCodeRuleProposals } from '@/lib/code-rule-passes'
import {
  type Decision,
  type Requirement,
  useDecisions,
  useDesignReview,
  useModelDesignReview,
  useRequirements,
} from '@/lib/design-records'
import { type DesignSearch, reviewCount, visibleDesignView } from '@/lib/design-views'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'
import { type DiagramList, useProjectDiagrams } from '@/lib/project-diagrams'
import { useRequirementVerdicts, useRequirementVerdictsOn } from '@/lib/requirement-verdicts'

/** The dialog's subject: a new one, or the one being changed; null while closed. */
type Draft<T> = { item?: T } | null

/** What the views share: the records, what is on, and how much each view holds. */
function useDesignRecords(projectId: number) {
  const requirements = useRequirements(projectId)
  const decisions = useDecisions(projectId)
  const review = useDesignReview(projectId)
  const diagrams = useProjectDiagrams(projectId).list
  // Requirement links and verdicts: behind their own flag, with the code maps they read.
  const verdictsOn = useRequirementVerdictsOn()
  const rulesOn = useFeature('code-graph') && verdictsOn
  const verdicts = useRequirementVerdicts(projectId, verdictsOn)
  const rules = useCodeRuleProposals(projectId, rulesOn)
  // Both are runs of the owner's model, and a project has one at a time: each view holds its own
  // start while the other's run is under way.
  const verdictRun = useAiRuns(projectId, 'requirement_verdicts', verdictsOn).data?.data.at(0)
  const ruleRun = useAiRuns(projectId, 'code_rules', rulesOn).data?.data.at(0)
  return {
    requirements,
    decisions,
    diagrams,
    verdictsOn,
    rulesOn,
    verdicts,
    rules,
    review,
    verdictRun,
    ruleRun,
    counts: {
      requirements: requirements.data?.length,
      decisions: decisions.data?.length,
      rules: rules.data?.length,
      review:
        review.data && (verdicts.data || !verdictsOn)
          ? reviewCount(verdicts.data ?? [], review.data.modelFindings)
          : undefined,
    },
  }
}

export function DesignTab({
  projectId,
  search,
  onSearch,
}: {
  projectId: number
  /** The tab's part of the address: the view, its search and filters, the open item. */
  search: DesignSearch
  onSearch: (change: Partial<DesignSearch>) => void
}) {
  const records = useDesignRecords(projectId)
  const { requirements, decisions, diagrams, verdictsOn, rulesOn, verdicts, counts } = records
  const { verdictRun, ruleRun } = records
  // Here and not in the Review view: its progress and its error outlive a change of view.
  const modelReview = useModelDesignReview(projectId)
  const [requirement, setRequirement] = React.useState<Draft<Requirement>>(null)
  const [decision, setDecision] = React.useState<Draft<Decision>>(null)
  const view = visibleDesignView(search.list, { rules: rulesOn })

  return (
    <div className="flex flex-col gap-6">
      <DeprecatedCallsNotice enabled={verdictsOn} />
      <DesignNav projectId={projectId} view={view} flags={{ rules: rulesOn }} counts={counts} />
      {view === 'requirements' && (
        <RequirementsView
          projectId={projectId}
          search={search}
          onSearch={onSearch}
          requirements={requirements}
          verdicts={verdictsOn ? verdicts : null}
          runActive={isActiveRun(verdictRun) || isActiveRun(ruleRun)}
          onAdd={() => {
            setRequirement({})
          }}
          onEdit={(item) => {
            setRequirement({ item })
          }}
        />
      )}
      {view === 'decisions' && (
        <DecisionsView
          projectId={projectId}
          search={search}
          onSearch={onSearch}
          decisions={decisions}
          requirements={requirements}
          diagrams={diagrams}
          onAdd={() => {
            setDecision({})
          }}
          onEdit={(item) => {
            setDecision({ item })
          }}
        />
      )}
      {view === 'rules' && (
        <RulesView
          projectId={projectId}
          search={search}
          onSearch={onSearch}
          rules={records.rules}
          held={requirements.data?.length}
          run={ruleRun}
          blocked={isActiveRun(verdictRun)}
        />
      )}
      {view === 'review' && (
        <ReviewView
          projectId={projectId}
          search={search}
          onSearch={onSearch}
          requirements={requirements}
          decisions={decisions}
          diagrams={diagrams}
          review={records.review}
          verdicts={verdictsOn ? verdicts : null}
          run={verdictRun}
          blocked={isActiveRun(ruleRun)}
          modelReview={modelReview}
          onEdit={(item) => {
            setRequirement({ item })
          }}
        />
      )}
      <RequirementDialog
        projectId={projectId}
        draft={requirement}
        // A save that ends late closes its own form, not one opened since.
        onClose={() => {
          setRequirement((now) => (now === requirement ? null : now))
        }}
      />
      <DecisionDialog
        projectId={projectId}
        draft={decision}
        decisions={decisions.data ?? []}
        requirements={requirements}
        diagrams={diagrams}
        onClose={() => {
          setDecision((now) => (now === decision ? null : now))
        }}
      />
    </div>
  )
}

function RequirementDialog({
  projectId,
  draft,
  onClose,
}: {
  projectId: number
  draft: Draft<Requirement>
  onClose: () => void
}) {
  const t = useT().design
  return (
    <Dialog
      open={draft !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{draft?.item ? t.editRequirement : t.newRequirement}</DialogTitle>
        </DialogHeader>
        {draft && (
          <RequirementForm projectId={projectId} requirement={draft.item} onDone={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function DecisionDialog({
  projectId,
  draft,
  decisions,
  requirements,
  diagrams,
  onClose,
}: {
  projectId: number
  draft: Draft<Decision>
  decisions: readonly Decision[]
  requirements: UseQueryResult<Requirement[]>
  diagrams: DiagramList
  onClose: () => void
}) {
  const t = useT().design
  return (
    <Dialog
      open={draft !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{draft?.item ? t.editDecision : t.newDecision}</DialogTitle>
        </DialogHeader>
        {draft && (
          <DecisionForm
            projectId={projectId}
            decision={draft.item}
            decisions={decisions}
            requirements={requirements}
            diagrams={diagrams}
            onDone={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
