// The Review view's first group: every verdict other than "met", and any stale one, a row each;
// its evidence is in the requirement's sheet. Under them, what a review cannot read, and why.
import type { UseQueryResult } from '@tanstack/react-query'
import { RotateCcwIcon } from 'lucide-react'
import * as React from 'react'

import { BadgeDot } from '@/components/ui/badge'
import { toast } from '@/components/ui/sonner'
import {
  Fold,
  type Resolution,
  ResolveActions,
  ReviewGroup,
  RowAction,
} from '@/design/review-parts'
import type { useRowFocus } from '@/design/use-row-focus'
import type { VerdictRerun } from '@/design/use-verdict-rerun'
import { ListState, RowButton } from '@/design/view-parts'
import { WindowList } from '@/design/window-list'
import { getErrorMessage } from '@/lib/client'
import type { Requirement } from '@/lib/design-records'
import { useT } from '@/lib/locale'
import { VERDICT_TONE } from '@/lib/requirement-review'
import { type RequirementVerdict, useResolveVerdict } from '@/lib/requirement-verdicts'

export function VerdictsToHandle({
  projectId,
  verdicts,
  shown,
  requirements,
  unreadableIds,
  focus,
  rerunOf,
  onOpen,
}: {
  projectId: number
  verdicts: UseQueryResult<RequirementVerdict[]>
  /** Those to handle, in the order shown. */
  shown: readonly RequirementVerdict[]
  /** Whose statements name the verdicts. */
  requirements: UseQueryResult<Requirement[]>
  unreadableIds: readonly number[]
  focus: ReturnType<typeof useRowFocus>
  rerunOf: (requirementId: number) => VerdictRerun
  onOpen: (requirementId: number) => void
}) {
  const t = useT().requirementVerdicts
  const { requirementsFailed } = useT().design
  const resolve = useResolveVerdict(projectId)
  const { listRef, titleRef, onRowGone } = focus
  const statementOf = (all: readonly Requirement[], id: number) =>
    all.find((item) => item.id === id)?.statement ?? t.requirementGone

  const mark = (verdict: RequirementVerdict, resolution: Resolution, index: number) => {
    // Not `mutate`: the row may be gone once it is marked, and its callbacks with it.
    resolve
      .mutateAsync({ id: verdict.id, resolution })
      .then(() => {
        onRowGone(index)
      })
      .catch((error: unknown) => {
        toast.error(getErrorMessage(error, t.resolveFailed))
      })
  }

  return (
    <ReviewGroup title={t.toHandle} text={t.toHandleText} titleRef={titleRef}>
      <ListState query={verdicts} failed={t.verdictsFailed}>
        {() =>
          shown.length === 0 ? (
            <p className="m-0 text-[13px] text-muted-foreground">{t.nothingToHandle}</p>
          ) : (
            <ListState query={requirements} failed={requirementsFailed}>
              {(all) => (
                <WindowList
                  ref={listRef}
                  aria-label={t.toHandle}
                  items={shown}
                  getKey={(verdict) => verdict.id}
                  estimateSize={() => 48}
                  renderItem={(verdict, index) => (
                    <VerdictRow
                      verdict={verdict}
                      statement={statementOf(all, verdict.requirementId)}
                      rerun={rerunOf(verdict.requirementId)}
                      busy={resolve.isPending}
                      onOpen={() => {
                        onOpen(verdict.requirementId)
                      }}
                      onResolve={(resolution) => {
                        mark(verdict, resolution, index)
                      }}
                    />
                  )}
                />
              )}
            </ListState>
          )
        }
      </ListState>
      {unreadableIds.length > 0 && (
        <Fold title={t.unreadableTitle} count={unreadableIds.length}>
          <p className="m-0 mb-2 max-w-prose text-muted-foreground">{t.unreadableText}</p>
          <ListState query={requirements} failed={requirementsFailed}>
            {(all) => (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-foreground">
                {unreadableIds.map((id) => (
                  <li key={id}>{statementOf(all, id)}</li>
                ))}
              </ul>
            )}
          </ListState>
        </Fold>
      )}
    </ReviewGroup>
  )
}

function VerdictRow({
  verdict,
  statement,
  rerun,
  busy,
  onOpen,
  onResolve,
}: {
  verdict: RequirementVerdict
  statement: string
  rerun: VerdictRerun
  busy: boolean
  onOpen: () => void
  onResolve: (resolution: Resolution) => void
}) {
  const t = useT().requirementVerdicts
  const reasonId = React.useId()
  const held = verdict.stale && rerun.reason !== null
  return (
    <div className="relative flex flex-wrap items-start gap-x-4 gap-y-1 border-b border-border-subtle px-2 py-2.5 leading-5 transition-colors duration-fast hover:bg-accent/50 md:grid md:grid-cols-[10rem_minmax(0,1fr)_auto]">
      <span className="flex items-center gap-2 text-[13px] text-fg-secondary">
        <BadgeDot className={VERDICT_TONE[verdict.verdict]} />
        {t.verdictValues[verdict.verdict]}
        {verdict.stale && <span className="text-warning">{t.stale}</span>}
      </span>
      <div className="min-w-0 basis-full">
        <RowButton onClick={onOpen}>{statement}</RowButton>
        {held && (
          <p id={reasonId} className="m-0 text-[13px] text-muted-foreground">
            {rerun.reason}
          </p>
        )}
      </div>
      <div className="relative z-1 -ml-2 flex flex-wrap items-center gap-1 md:-my-1 md:ml-0 md:justify-end">
        {verdict.stale && (
          <RowAction
            icon={<RotateCcwIcon aria-hidden />}
            word={t.rerun}
            name={t.rerunOf(statement)}
            disabled={held}
            describedBy={held ? reasonId : undefined}
            onClick={rerun.onRun}
          />
        )}
        <ResolveActions
          name={statement}
          resolution={verdict.resolution}
          disabled={busy}
          onResolve={onResolve}
        />
      </div>
    </div>
  )
}
