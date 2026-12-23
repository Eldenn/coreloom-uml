// Where a run of the owner's model stands (a job: `src/lib/ai-runs.ts`): waiting, running with
// how far it got and a Stop, then how it ended and why, on one
// line. One component for every kind of run.
import { SquareIcon, TriangleAlertIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { type AiRun, isActiveRun, useCancelRun } from '@/lib/ai-runs'
import { useLocale, useT } from '@/lib/locale'
import { formatTokens, formatUsd } from '@/lib/requirement-review'
import { cn } from '@/lib/utils'

type Messages = ReturnType<typeof useT>['aiRuns']

/**
 * What the run spent against its cap once its job counts it, in dollars or, for a provider with
 * no price table, in tokens; before that the cap alone, when one was asked.
 */
function spentOrCap(t: Messages, run: AiRun, locale: string): string | null {
  if (run.spentUsd !== null && run.capUsd !== null)
    return t.spent(formatUsd(run.spentUsd, locale), formatUsd(run.capUsd, locale))
  if (run.tokens !== null && run.capTokens !== null) {
    const { input, cacheWrite, output } = run.tokens
    return t.spentTokens(
      formatTokens(input + cacheWrite + output, locale),
      formatTokens(run.capTokens, locale),
    )
  }
  return run.capUsd === null ? null : t.cap(formatUsd(run.capUsd, locale))
}

export function AiRunProgress({
  run,
  label,
}: {
  run: AiRun
  /** What the run counts, as a heading: "Modules read". */
  label: string
}) {
  const t = useT().aiRuns
  const { locale } = useLocale()
  const cancel = useCancelRun()
  const { done, total } = run.progress
  const counted = t.progress(label, done, total)
  const cap = spentOrCap(t, run, locale)

  const line = 'm-0 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1'

  if (isActiveRun(run)) {
    const stopping = run.cancelRequested || cancel.isPending
    const state = stopping
      ? t.status.stopping
      : t.status[run.status === 'queued' ? 'queued' : 'running']
    return (
      <section
        aria-label={label}
        className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-foreground"
      >
        <p role="status" className={line}>
          <span className="flex items-center gap-2">
            <Spinner />
            {state}
          </span>
          <span className="tabular-nums">{counted}</span>
        </p>
        <Progress
          value={total === 0 ? 0 : (done / total) * 100}
          aria-label={label}
          className="w-24"
        />
        {cap && <span className="text-muted-foreground tabular-nums">{cap}</span>}
        <Button
          variant="outline"
          size="sm"
          disabled={stopping}
          onClick={() => {
            cancel.mutate(run, {
              onError: () => {
                toast.error(t.stopFailed)
              },
            })
          }}
        >
          <SquareIcon aria-hidden /> {t.stop}
        </Button>
      </section>
    )
  }

  const ended = run.status === 'done' || run.status === 'cancelled' ? run.status : 'failed'
  const details = [counted, cap].filter((value) => value !== null).join(' · ')
  return (
    <section aria-label={label} className="text-[13px]">
      <p role="status" className={line}>
        <span className="flex items-start gap-2 text-foreground">
          {run.outcome !== null && (
            <TriangleAlertIcon
              aria-hidden
              className={cn(
                'mt-0.5 size-4 shrink-0',
                run.status === 'failed' ? 'text-destructive' : 'text-warning',
              )}
            />
          )}
          {run.outcome === null ? t.status[ended] : t.outcomes[run.outcome]}
        </span>
        <span className="text-muted-foreground tabular-nums">{details}</span>
      </p>
    </section>
  )
}
