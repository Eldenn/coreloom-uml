// The Review view: what does not hold, in the code (the verdicts of a run of the owner's model), in
// the views (its review of them) and in the records themselves. The open ones first; those handled
// show when asked for.
import type { UseQueryResult } from '@tanstack/react-query'
import * as React from 'react'

import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { AiRunProgress } from '@/design/ai-run-progress'
import { type ModelDesignReview, RecordFindings, ViewFindings } from '@/design/design-review'
import { JudgeRequirements } from '@/design/requirement-review'
import { RequirementSheet } from '@/design/requirement-sheet'
import { RunStartRefused } from '@/design/run-start-refused'
import { useRowFocus } from '@/design/use-row-focus'
import { useVerdictRerun } from '@/design/use-verdict-rerun'
import { VerdictsToHandle } from '@/design/verdicts-to-handle'
import { ListState, Note, ViewHeader } from '@/design/view-parts'
import { type AiRun, isActiveRun } from '@/lib/ai-runs'
import type { Decision, DesignReview, Requirement } from '@/lib/design-records'
import { type DesignSearch, needsHandling, openFirst } from '@/lib/design-views'
import { useStoredProvider } from '@/lib/llm-provider'
import { useT } from '@/lib/locale'
import type { DiagramList } from '@/lib/project-diagrams'
import { sortVerdicts } from '@/lib/requirement-review'
import type { RequirementVerdict } from '@/lib/requirement-verdicts'

export function ReviewView({
  projectId,
  search,
  onSearch,
  requirements,
  decisions,
  diagrams,
  review,
  verdicts,
  run,
  blocked,
  modelReview,
  onEdit,
}: {
  projectId: number
  search: DesignSearch
  onSearch: (change: Partial<DesignSearch>) => void
  requirements: UseQueryResult<Requirement[]>
  decisions: UseQueryResult<Decision[]>
  diagrams: DiagramList
  review: UseQueryResult<DesignReview>
  /** Null while links and verdicts are off. */
  verdicts: UseQueryResult<RequirementVerdict[]> | null
  /** The newest run that judged the requirements, if any. */
  run: AiRun | undefined
  /** A run for rules in the code waits or runs: one run at a time per project. */
  blocked: boolean
  modelReview: ModelDesignReview
  onEdit: (requirement: Requirement) => void
}) {
  const t = useT()
  const provider = useStoredProvider()
  const titleRef = React.useRef<HTMLHeadingElement>(null)
  const switchId = React.useId()
  const focus = useRowFocus()
  const active = isActiveRun(run)
  const runActive = active || blocked
  const { estimate, failedCheck, refused, rerunOf } = useVerdictRerun(projectId, {
    wanted: verdicts !== null,
    held: runActive,
  })
  const handled = search.handled === true
  // Open first, stale first among them.
  const shown = openFirst(sortVerdicts((verdicts?.data ?? []).filter(needsHandling)), handled)
  const placeOf = (item: Requirement) =>
    shown.findIndex((verdict) => verdict.requirementId === item.id)

  return (
    <div className="flex flex-col gap-4">
      <ViewHeader
        title={t.design.review}
        description={t.design.reviewDescription}
        titleRef={titleRef}
      >
        {verdicts && (
          <JudgeRequirements
            projectId={projectId}
            provider={provider}
            upToDate={estimate?.upToDate ?? 0}
            active={active}
            blocked={blocked}
            onStarted={() => {
              titleRef.current?.focus()
            }}
          />
        )}
      </ViewHeader>
      {verdicts && (
        <RunState
          run={run}
          blocked={blocked}
          ready={provider !== null}
          refused={refused}
          minCapUsd={estimate?.minCapUsd ?? 0}
        />
      )}
      {failedCheck && (
        <ListState query={failedCheck} failed={t.requirementVerdicts.estimateFailed}>
          {() => null}
        </ListState>
      )}
      <div className="flex items-center gap-2">
        <Switch
          id={switchId}
          size="sm"
          checked={handled}
          onCheckedChange={(on) => {
            onSearch({ handled: on ? true : undefined })
          }}
        />
        <Label htmlFor={switchId} className="text-[13px] font-normal">
          {t.design.showHandled}
        </Label>
      </div>
      <div className="flex flex-col gap-10">
        {verdicts && (
          <VerdictsToHandle
            projectId={projectId}
            verdicts={verdicts}
            shown={shown}
            requirements={requirements}
            unreadableIds={estimate?.unreadableRequirementIds ?? []}
            focus={focus}
            rerunOf={rerunOf}
            onOpen={(id) => {
              onSearch({ item: id })
            }}
          />
        )}
        <ListState query={review} failed={t.design.reviewFailed}>
          {({ findings, modelFindings }) => (
            <>
              <ViewFindings
                projectId={projectId}
                findings={modelFindings}
                handled={handled}
                requirements={requirements}
                decisions={decisions}
                diagrams={diagrams}
                run={modelReview}
              />
              <RecordFindings findings={findings} />
            </>
          )}
        </ListState>
      </div>
      <RequirementSheet
        projectId={projectId}
        requirement={requirements.data?.find((item) => item.id === search.item)}
        verdicts={verdicts}
        runActive={runActive}
        onEdit={onEdit}
        onDelete={(item) => {
          focus.markRemoved(placeOf(item))
        }}
        onDeleted={(item) => {
          onSearch({ item: undefined })
          focus.onRowGone(placeOf(item))
        }}
        onClose={() => {
          onSearch({ item: undefined })
        }}
        onClosed={(item) => {
          focus.onSheetClosed(placeOf(item))
        }}
      />
    </div>
  )
}

/** Where the last run stands, and why another cannot start. */
function RunState({
  run,
  blocked,
  ready,
  refused,
  minCapUsd,
}: {
  run: AiRun | undefined
  blocked: boolean
  /** A provider is set. */
  ready: boolean
  /** Why judging one again could not start. */
  refused: Error | null
  minCapUsd: number
}) {
  const t = useT().requirementVerdicts
  return (
    <>
      {!ready && <Note>{t.noProvider}</Note>}
      {blocked && <Note>{t.otherRunRunning}</Note>}
      {run && <AiRunProgress run={run} label={t.progressLabel} />}
      {refused && (
        <RunStartRefused
          error={refused}
          minCapUsd={minCapUsd}
          failed={t.startFailed}
          capBelowCall={t.capBelowCall}
        />
      )}
    </>
  )
}
