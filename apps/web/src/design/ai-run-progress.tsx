// Where a run of the owner's model stands (a job: `src/lib/ai-runs.ts`): waiting, running with
// how far it got and a Stop, then how it ended and why. One component for every kind of run.
import { SquareIcon } from 'lucide-react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { type AiRun, isActiveRun, useCancelRun } from '@/lib/ai-runs'
import { useLocale, useT } from '@/lib/locale'
import { formatTokens, formatUsd } from '@/lib/requirement-review'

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

  if (isActiveRun(run)) {
    const stopping = run.cancelRequested || cancel.isPending
    const state = stopping
      ? t.status.stopping
      : t.status[run.status === 'queued' ? 'queued' : 'running']
    return (
      <section aria-label={label} className="flex flex-col gap-3">
        <Progress value={total === 0 ? 0 : (done / total) * 100} aria-label={label} />
        <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <p role="status" className="m-0 flex flex-wrap items-center gap-2 text-foreground">
            <Spinner />
            <span>{state}</span>
            <span className="tabular-nums">{counted}</span>
          </p>
          {cap && <p className="m-0 text-muted-foreground tabular-nums">{cap}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
          <p className="m-0 text-[13px] text-muted-foreground">{t.leave}</p>
        </div>
      </section>
    )
  }

  const ended = run.status === 'done' || run.status === 'cancelled' ? run.status : 'failed'
  const details = [counted, cap].filter((value) => value !== null).join(' · ')
  return (
    <section aria-label={label} className="flex flex-col gap-2">
      {run.outcome === null ? (
        <p role="status" className="m-0 text-sm text-foreground">
          {t.status[ended]} <span className="tabular-nums">{details}</span>
        </p>
      ) : (
        <Alert variant={run.status === 'failed' ? 'destructive' : 'warning'}>
          <AlertTitle>{t.outcomes[run.outcome]}</AlertTitle>
          <AlertDescription className="tabular-nums">{details}</AlertDescription>
        </Alert>
      )}
    </section>
  )
}
