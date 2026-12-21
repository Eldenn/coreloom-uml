// The requirement review (behind `requirement-verdicts`): what judging the requirements with a
// confirmed code link would cost at most, the cap, then the review itself, a job this page starts
// and then only reads (it can be left and found again), and the verdicts, each a finding to mark
// done or dismiss.
import { Link } from '@tanstack/react-router'
import { RotateCcwIcon } from 'lucide-react'
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FindingCard } from '@/components/ui/finding-card'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { AiRunProgress } from '@/design/ai-run-progress'
import { CapField } from '@/design/review-cap-field'
import { RunStartRefused } from '@/design/run-start-refused'
import { type AiRun, isActiveRun, useAiRuns } from '@/lib/ai-runs'
import { getErrorMessage } from '@/lib/client'
import type { Requirement } from '@/lib/design-records'
import { type StoredProvider, useStoredProvider } from '@/lib/llm-provider'
import { useLocale, useT } from '@/lib/locale'
import {
  type CapProblem,
  capProblem,
  evidencePlace,
  formatTokens,
  formatUsd,
  shortCommit,
  sortVerdicts,
  VERDICT_STATUS,
  verdictComment,
} from '@/lib/requirement-review'
import {
  type RequirementVerdict,
  type ReviewEstimate,
  useRequirementVerdicts,
  useResolveVerdict,
  useReviewEstimate,
} from '@/lib/requirement-verdicts'
import { useSettled } from '@/lib/use-settled'
import { useStartVerdictRun } from '@/lib/verdict-runs'

export function RequirementReview({
  projectId,
  requirements,
  blocked = false,
  onRunningChange,
}: {
  projectId: number
  requirements: readonly Requirement[]
  /** A run for rules in the code waits or runs: one run at a time per project. */
  blocked?: boolean
  /** Whether a review waits or runs. */
  onRunningChange?: (running: boolean) => void
}) {
  const t = useT().requirementVerdicts
  const provider = useStoredProvider()
  const latest = useAiRuns(projectId, 'requirement_verdicts').data?.data.at(0)
  const active = isActiveRun(latest)
  React.useEffect(() => {
    onRunningChange?.(active)
  }, [onRunningChange, active])

  return (
    <Card role="region" aria-labelledby="requirement-review-title">
      <CardHeader>
        <CardTitle id="requirement-review-title">{t.review}</CardTitle>
        <CardDescription>{t.reviewDescription}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {provider ? (
          <ReviewRunner
            projectId={projectId}
            provider={provider}
            requirements={requirements}
            blocked={blocked}
            latest={latest}
          />
        ) : (
          <>
            <div className="flex flex-col gap-3">
              <p className="m-0 text-sm text-muted-foreground">{t.noProvider}</p>
              <Button variant="outline" size="sm" className="w-fit" asChild>
                <Link to="/settings">{t.openSettings}</Link>
              </Button>
            </div>
            {/* The last review stays readable (and can be stopped) whatever the provider set now. */}
            {latest && <AiRunProgress run={latest} label={t.progressLabel} />}
          </>
        )}
      </CardContent>
    </Card>
  )
}

/** How long a typed cap waits before the estimate is read again for it. */
const CAP_SETTLE_MS = 400

/**
 * The estimate for the cap the owner types: read again for a cap the API accepts once the owner
 * stops typing, the figures shown meanwhile kept. `problem` says why the cap typed cannot be sent.
 */
function useCappedEstimate(projectId: number, provider: StoredProvider) {
  const [cap, setCap] = React.useState<number | null>(null)
  const settledCap = useSettled(cap, CAP_SETTLE_MS)
  const [bounds, setBounds] = React.useState<{ min: number; max: number } | null>(null)
  const asked =
    bounds && capProblem(settledCap, bounds.min, bounds.max) === null ? settledCap : null
  const estimate = useReviewEstimate(projectId, provider, asked)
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
  requirements,
  blocked,
  latest,
}: {
  projectId: number
  provider: StoredProvider
  requirements: readonly Requirement[]
  blocked: boolean
  /** The project's newest review, if any: a job this page only reads. */
  latest: AiRun | undefined
}) {
  const t = useT().requirementVerdicts
  const { locale } = useLocale()
  const { estimate, capUsd, problem, setCap } = useCappedEstimate(projectId, provider)
  const starter = useStartVerdictRun(projectId)
  const data = estimate.data
  const judgeable = new Set(data?.requirementIds ?? [])
  const active = isActiveRun(latest)
  const held = active || starter.isPending
  /** Every requirement the estimate counts, or only those named (a stale verdict asked again). */
  const start = (requirementIds?: readonly number[]) => {
    if (!data || problem || blocked || held) return
    starter.mutate({
      provider,
      requirementIds,
      locale: locale === 'fr' ? 'fr' : 'en',
      capUsd: data.priced && capUsd !== null ? capUsd : undefined,
    })
  }

  return (
    <>
      <EstimateGate
        estimate={data}
        failed={estimate.isError}
        onRetry={() => void estimate.refetch()}
      >
        {(ready) => (
          <ReviewSetup
            estimate={ready}
            capUsd={capUsd}
            problem={problem}
            held={held}
            starting={starter.isPending}
            blocked={blocked}
            onCapChange={setCap}
            onStart={() => {
              start()
            }}
          />
        )}
      </EstimateGate>
      {starter.isError && !active && (
        <RunStartRefused
          error={starter.error}
          minCapUsd={data?.minCapUsd ?? 0}
          failed={t.startFailed}
          capBelowCall={t.capBelowCall}
        />
      )}
      {data && data.unreadableRequirementIds.length > 0 && (
        <Unreadable ids={data.unreadableRequirementIds} requirements={requirements} />
      )}
      {latest && <AiRunProgress run={latest} label={t.progressLabel} />}
      <VerdictList
        projectId={projectId}
        requirements={requirements}
        canRerun={(id) => !held && !blocked && problem === null && judgeable.has(id)}
        onRerun={(id) => {
          start([id])
        }}
      />
    </>
  )
}

/** The estimate's loading, its failure, and why there is nothing to judge; else `children`. */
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
  if (estimate.codeMapId === null)
    return <p className="m-0 text-sm text-muted-foreground">{t.noMapForReview}</p>
  if (estimate.requirementIds.length === 0)
    return <p className="m-0 text-sm text-muted-foreground">{t.nothingToJudge}</p>
  return children(estimate)
}

/** Before launch: the most it may cost, the cap, who pays, what starting does, and the button. */
function ReviewSetup({
  estimate,
  capUsd,
  problem,
  held,
  starting,
  blocked,
  onCapChange,
  onStart,
}: {
  estimate: ReviewEstimate
  capUsd: number | null
  problem: CapProblem | null
  /** A review waits, runs or is being started: nothing can be changed or started until it ends. */
  held: boolean
  starting: boolean
  blocked: boolean
  onCapChange: (value: number | null) => void
  onStart: () => void
}) {
  const t = useT().requirementVerdicts
  const { locale } = useLocale()
  const checkedOn = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(estimate.pricesCheckedOn),
  )
  return (
    <div className="flex flex-col gap-4">
      <EstimateFigures estimate={estimate} capUsd={capUsd} />
      {estimate.priced ? (
        <CapField
          estimate={estimate}
          value={capUsd}
          problem={problem}
          disabled={held}
          onChange={onCapChange}
        />
      ) : (
        <p className="m-0 text-[13px] text-muted-foreground">
          {t.capTokens(formatTokens(estimate.capTokens ?? 0, locale))}
        </p>
      )}
      <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{t.whoPays(checkedOn)}</p>
      <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{t.startText}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={held || blocked || problem !== null} onClick={onStart}>
          {starting && <Spinner className="text-current" />}
          {t.start}
        </Button>
        {blocked && !held && (
          <p className="m-0 text-[13px] text-muted-foreground">{t.otherRunRunning}</p>
        )}
      </div>
    </div>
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

/** The requirements a review leaves out, and why: nothing they are linked to is a file. */
function Unreadable({
  ids,
  requirements,
}: {
  ids: readonly number[]
  requirements: readonly Requirement[]
}) {
  const t = useT().requirementVerdicts
  const statements = ids.map(
    (id) => requirements.find((item) => item.id === id)?.statement ?? t.requirementGone,
  )
  return (
    <section aria-labelledby="requirement-unreadable-title" className="flex flex-col gap-2">
      <h3 id="requirement-unreadable-title" className="m-0 text-sm font-medium">
        {t.unreadableTitle}
      </h3>
      <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{t.unreadableText}</p>
      <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px] text-foreground">
        {statements.map((statement, index) => (
          <li key={ids[index]}>{statement}</li>
        ))}
      </ul>
    </section>
  )
}

/** Every requirement's current verdict: open first, stale first among them. */
function VerdictList({
  projectId,
  requirements,
  canRerun,
  onRerun,
}: {
  projectId: number
  requirements: readonly Requirement[]
  canRerun: (requirementId: number) => boolean
  onRerun: (requirementId: number) => void
}) {
  const t = useT().requirementVerdicts
  const verdicts = useRequirementVerdicts(projectId, true).data?.verdicts
  if (!verdicts) return null
  return (
    <section aria-labelledby="requirement-verdicts-title" className="flex flex-col gap-3">
      <h3 id="requirement-verdicts-title" className="m-0 text-sm font-medium">
        {t.verdicts}
      </h3>
      {verdicts.length === 0 ? (
        <p className="m-0 text-[13px] text-muted-foreground">{t.noVerdict}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {sortVerdicts(verdicts).map((verdict) => (
            <VerdictItem
              key={verdict.id}
              projectId={projectId}
              verdict={verdict}
              statement={
                requirements.find((item) => item.id === verdict.requirementId)?.statement ??
                t.requirementGone
              }
              canRerun={canRerun(verdict.requirementId)}
              onRerun={() => {
                onRerun(verdict.requirementId)
              }}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function VerdictItem({
  projectId,
  verdict,
  statement,
  canRerun,
  onRerun,
}: {
  projectId: number
  verdict: RequirementVerdict
  statement: string
  canRerun: boolean
  onRerun: () => void
}) {
  const t = useT().requirementVerdicts
  const { locale } = useLocale()
  const resolve = useResolveVerdict(projectId)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
    new Date(verdict.updatedAt),
  )
  return (
    <li className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
        {verdict.stale && (
          <>
            <Badge variant="warning">{t.stale}</Badge>
            <span>{t.staleText}</span>
          </>
        )}
        <span>{t.verdictOf(verdict.provider.model, date, shortCommit(verdict.commit))}</span>
        {verdict.stale && (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={!canRerun}
            aria-label={t.rerunOf(statement)}
            title={canRerun ? undefined : t.rerunNotLinked}
            onClick={onRerun}
          >
            <RotateCcwIcon aria-hidden /> {t.rerun}
          </Button>
        )}
      </div>
      <FindingCard
        title={statement}
        status={VERDICT_STATUS[verdict.verdict]}
        statusLabel={t.verdictValues[verdict.verdict]}
        comment={verdictComment(verdict.comment, verdict.missing, t.missingTitle)}
        evidence={verdict.evidence.map((item) => ({
          path: evidencePlace(item),
          ...(item.url ? { href: item.url } : {}),
        }))}
        resolution={verdict.resolution}
        disabled={resolve.isPending}
        onResolutionChange={(resolution) => {
          resolve.mutate(
            { id: verdict.id, resolution },
            {
              onError: (error) => {
                toast.error(getErrorMessage(error, t.resolveFailed))
              },
            },
          )
        }}
      />
      {/* The comment is plain text (never linked): a third party may have steered it. */}
      <p className="m-0 text-[12px] text-muted-foreground">{t.opinion}</p>
    </li>
  )
}
