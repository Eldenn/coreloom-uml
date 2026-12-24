// "Judge the requirements" (behind `requirement-verdicts`): what judging the requirements with a
// confirmed code link would cost at most, the cap, and the start of the run, a job: the Review view
// reads its state and lists the verdicts. Those whose verdict is current are left out unless the
// owner asks for all.
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { CapField } from '@/design/review-cap-field'
import { RunDialog, RunDialogFooter } from '@/design/run-dialog'
import { RunStartRefused } from '@/design/run-start-refused'
import type { StoredProvider } from '@/lib/llm-provider'
import { useLocale, useT } from '@/lib/locale'
import { type CapProblem, capProblem, formatTokens, formatUsd } from '@/lib/requirement-review'
import {
  type ReviewEstimate,
  useReviewEstimate,
  type VerdictRunScope,
} from '@/lib/requirement-verdicts'
import { useSettled } from '@/lib/use-settled'
import { useStartVerdictRun } from '@/lib/verdict-runs'

/** "Judge the requirements": its button and its settings. */
export function JudgeRequirements({
  projectId,
  provider,
  upToDate,
  active,
  blocked,
  onStarted,
}: {
  projectId: number
  provider: StoredProvider | null
  /** How many requirements a run leaves out unless all are asked for. */
  upToDate: number
  /** A review waits or runs. */
  active: boolean
  /** A run for rules in the code waits or runs: one run at a time per project. */
  blocked: boolean
  /** Closed after a start: its button is held, focus goes elsewhere. */
  onStarted: () => void
}) {
  const t = useT().requirementVerdicts
  const [open, setOpen] = React.useState(false)
  return (
    <RunDialog
      open={open}
      onOpenChange={setOpen}
      action={t.judge}
      title={t.judge}
      description={t.reviewDescription}
      ready={provider !== null}
      held={active || blocked}
      onStarted={onStarted}
    >
      {provider && (
        <ReviewRunner
          projectId={projectId}
          provider={provider}
          upToDate={upToDate}
          active={active}
          blocked={blocked}
          onStarted={() => {
            setOpen(false)
          }}
        />
      )}
    </RunDialog>
  )
}

/** How long a typed cap waits before the estimate is read again for it. */
const CAP_SETTLE_MS = 400

/**
 * The estimate for the cap the owner types: read again for a cap the API accepts once the owner
 * stops typing, the figures shown meanwhile kept. `problem` says why the cap typed cannot be sent.
 */
function useCappedEstimate(projectId: number, provider: StoredProvider, scope: VerdictRunScope) {
  const [cap, setCap] = React.useState<number | null>(null)
  const settledCap = useSettled(cap, CAP_SETTLE_MS)
  const [bounds, setBounds] = React.useState<{ min: number; max: number } | null>(null)
  const asked =
    bounds && capProblem(settledCap, bounds.min, bounds.max) === null ? settledCap : null
  const estimate = useReviewEstimate(projectId, provider, asked, scope)
  const data = estimate.data
  // The bounds come with the estimate (they depend on the provider): kept from the last answer.
  if (data?.priced && (bounds?.min !== data.minCapUsd || bounds.max !== data.maxCapUsd))
    setBounds({ min: data.minCapUsd, max: data.maxCapUsd })
  const capUsd = cap ?? data?.defaultCapUsd ?? null
  const problem = data?.priced ? capProblem(capUsd, data.minCapUsd, data.maxCapUsd) : null
  return { estimate, capUsd, problem, setCap }
}

function ReviewRunner({
  projectId,
  provider,
  upToDate,
  active,
  blocked,
  onStarted,
}: {
  projectId: number
  provider: StoredProvider
  upToDate: number
  active: boolean
  blocked: boolean
  onStarted: () => void
}) {
  const t = useT().requirementVerdicts
  const { locale } = useLocale()
  const [scope, setScope] = React.useState<VerdictRunScope>('pending')
  const { estimate, capUsd, problem, setCap } = useCappedEstimate(projectId, provider, scope)
  const starter = useStartVerdictRun(projectId)
  const data = estimate.data
  const held = active || starter.isPending
  const start = () => {
    if (!data) return
    starter.mutate(
      {
        provider,
        scope: scope === 'all' ? 'all' : undefined,
        locale: locale === 'fr' ? 'fr' : 'en',
        capUsd: data.priced && capUsd !== null ? capUsd : undefined,
      },
      { onSuccess: onStarted },
    )
  }

  return (
    <EstimateGate estimate={data} failed={estimate.isError} onRetry={() => void estimate.refetch()}>
      {(ready) => (
        <ReviewSetup
          estimate={ready}
          upToDate={upToDate}
          scope={scope}
          capUsd={capUsd}
          problem={problem}
          held={held}
          // The figures shown are still those of another choice.
          reading={estimate.isPlaceholderData}
          starting={starter.isPending}
          blocked={blocked}
          onScopeChange={setScope}
          onCapChange={setCap}
          onStart={start}
        >
          {starter.isError && (
            <RunStartRefused
              error={starter.error}
              minCapUsd={ready.minCapUsd}
              failed={t.startFailed}
              capBelowCall={t.capBelowCall}
            />
          )}
        </ReviewSetup>
      )}
    </EstimateGate>
  )
}

/** The estimate's loading, its failure, and why nothing can be read; else `children`. */
function EstimateGate({
  estimate,
  failed,
  onRetry,
  children,
}: {
  estimate: ReviewEstimate | undefined
  failed: boolean
  onRetry: () => void
  children: (estimate: ReviewEstimate) => React.ReactNode
}) {
  const t = useT().requirementVerdicts
  if (estimate === undefined && failed)
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.estimateFailed}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  if (estimate === undefined) return <Skeleton className="h-32 w-full" />
  if (estimate.codeMapId === null) return <p className="m-0 text-sm">{t.noMapForReview}</p>
  return children(estimate)
}

/** Before launch: what is judged, the most it may cost, the cap, who pays, and the button. */
function ReviewSetup({
  estimate,
  upToDate,
  scope,
  capUsd,
  problem,
  held,
  reading,
  starting,
  blocked,
  onScopeChange,
  onCapChange,
  onStart,
  children,
}: {
  estimate: ReviewEstimate
  upToDate: number
  scope: VerdictRunScope
  capUsd: number | null
  problem: CapProblem | null
  /** A review waits, runs or is being started: nothing can be changed or started until it ends. */
  held: boolean
  reading: boolean
  starting: boolean
  blocked: boolean
  onScopeChange: (scope: VerdictRunScope) => void
  onCapChange: (value: number | null) => void
  onStart: () => void
  /** Why the last start was refused. */
  children: React.ReactNode
}) {
  const t = useT().requirementVerdicts
  const id = React.useId()
  const count = estimate.requirementIds.length
  if (count === 0 && upToDate === 0) return <p className="m-0 text-sm">{t.nothingToJudge}</p>
  return (
    <div className="flex flex-col gap-4">
      {upToDate > 0 && (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-sm text-foreground">
            {count === 0 ? t.allUpToDate : t.upToDate(upToDate)}
          </p>
          <div className="flex items-center gap-2">
            <Checkbox
              id={id}
              checked={scope === 'all'}
              disabled={held}
              onCheckedChange={(checked) => {
                onScopeChange(checked === true ? 'all' : 'pending')
              }}
            />
            <Label htmlFor={id}>{t.judgeAll}</Label>
          </div>
        </div>
      )}
      {count > 0 && (
        <CostAndCap
          estimate={estimate}
          capUsd={capUsd}
          problem={problem}
          disabled={held}
          onCapChange={onCapChange}
        />
      )}
      {children}
      <RunDialogFooter>
        {blocked && !held && (
          <p className="m-0 min-w-0 flex-1 text-[13px] text-muted-foreground">
            {t.otherRunRunning}
          </p>
        )}
        <Button
          disabled={held || reading || blocked || count === 0 || problem !== null}
          onClick={onStart}
        >
          {starting && <Spinner className="text-current" />}
          {t.start}
        </Button>
      </RunDialogFooter>
    </div>
  )
}

function CostAndCap({
  estimate,
  capUsd,
  problem,
  disabled,
  onCapChange,
}: {
  estimate: ReviewEstimate
  capUsd: number | null
  problem: CapProblem | null
  disabled: boolean
  onCapChange: (value: number | null) => void
}) {
  const t = useT().requirementVerdicts
  const { locale } = useLocale()
  const checkedOn = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(estimate.pricesCheckedOn),
  )
  return (
    <>
      <EstimateFigures estimate={estimate} capUsd={capUsd} />
      {estimate.priced ? (
        <CapField
          estimate={estimate}
          value={capUsd}
          problem={problem}
          disabled={disabled}
          onChange={onCapChange}
        />
      ) : (
        <p className="m-0 text-[13px] text-muted-foreground">
          {t.capTokens(formatTokens(estimate.capTokens ?? 0, locale))}
        </p>
      )}
      <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{t.whoPays(checkedOn)}</p>
      <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{t.startText}</p>
    </>
  )
}

function EstimateFigures({
  estimate,
  capUsd,
}: {
  estimate: ReviewEstimate
  capUsd: number | null
}) {
  const t = useT().requirementVerdicts
  const { locale } = useLocale()
  const per = estimate.perCall
  const amount = (usd: number | null, tokens: number) => {
    const count = formatTokens(tokens, locale)
    return usd === null ? t.tokens(count) : t.usdAndTokens(formatUsd(usd, locale), count)
  }
  const rows: [string, string][] = [
    [t.toJudge, formatTokens(estimate.requirementIds.length, locale)],
    [t.perRequirement, amount(per.usd, per.inputTokens + per.outputTokens)],
    [t.total, amount(estimate.totalUsd, estimate.totalTokens)],
  ]
  // What the API computed for this very cap (or, unpriced, for its token cap).
  const covered = !estimate.priced || estimate.capUsd === capUsd
  return (
    <>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
        {rows.map(([term, value]) => (
          <React.Fragment key={term}>
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="m-0 text-foreground tabular-nums">{value}</dd>
          </React.Fragment>
        ))}
      </dl>
      {covered && (
        <p
          className={
            estimate.requirementsAllowed < estimate.requirementIds.length
              ? 'm-0 text-[13px] text-warning'
              : 'm-0 text-[13px] text-muted-foreground'
          }
        >
          {t.capCovers(estimate.requirementsAllowed, estimate.requirementIds.length)}
        </p>
      )}
    </>
  )
}
