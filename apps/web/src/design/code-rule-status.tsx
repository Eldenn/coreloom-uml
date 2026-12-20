// Where a search for rules in the code stands while it reads module after module, then how it
// ended: the module being read, what it spent against the cap, why it stopped.
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Progress } from '@/components/ui/progress'
import type { PassProgress, RuleModule } from '@/lib/code-rule-passes'
import { useLocale, useT } from '@/lib/locale'
import { formatTokens, formatUsd } from '@/lib/requirement-review'
import { useProviderFailureText } from '@/llm/provider-failure'

type VerdictMessages = ReturnType<typeof useT>['requirementVerdicts']

/**
 * What the run spent against the owner's cap: the sessions it replaced plus the current one, in
 * dollars or, unpriced, in tokens.
 */
function spentText(progress: PassProgress, locale: string, v: VerdictMessages): string | null {
  const session = progress.review
  if (!session) return null
  const capUsd = progress.capUsd ?? session.capUsd
  if (capUsd !== null)
    return v.spent(
      formatUsd(progress.spentBeforeUsd + session.spentUsd, locale),
      formatUsd(capUsd, locale),
    )
  const { input, cacheWrite, output } = session.tokens
  return v.spentTokens(
    formatTokens(input + cacheWrite + output, locale),
    formatTokens(session.capTokens ?? 0, locale),
  )
}

/** Where the run stands while it reads, then how it ended. */
export function PassStatus({
  progress,
  running,
  modules,
}: {
  progress: PassProgress
  running: boolean
  modules: readonly RuleModule[]
}) {
  const v = useT().requirementVerdicts
  const { locale } = useLocale()
  const spent = spentText(progress, locale, v)
  if (running) return <RunningStatus progress={progress} modules={modules} spent={spent} />
  if (progress.total === 0) return null
  return <EndedStatus progress={progress} spent={spent} />
}

function RunningStatus({
  progress,
  modules,
  spent,
}: {
  progress: PassProgress
  modules: readonly RuleModule[]
  spent: string | null
}) {
  const t = useT().codeRules
  const name =
    progress.current === null
      ? null
      : (modules.find((module) => module.key === progress.current)?.name ?? progress.current)
  const status = name === null ? '' : t.reading(progress.answered + 1, progress.total, name)
  return (
    <section aria-label={t.progressLabel} className="flex flex-col gap-3">
      <Progress
        value={progress.total === 0 ? 0 : (progress.answered / progress.total) * 100}
        aria-label={t.progressLabel}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
        <p role="status" className="m-0 text-foreground">
          {status}
        </p>
        {spent && <p className="m-0 text-muted-foreground tabular-nums">{spent}</p>}
      </div>
    </section>
  )
}

function EndedStatus({ progress, spent }: { progress: PassProgress; spent: string | null }) {
  const t = useT().codeRules
  const failureText = useProviderFailureText()
  const { stopped } = progress
  const details = [
    t.done(progress.passed),
    progress.failure ? failureText(progress.failure) : null,
    spent,
  ].filter(Boolean)
  return (
    <section aria-label={t.progressLabel} className="flex flex-col gap-2">
      {stopped === null ? (
        <p role="status" className="m-0 text-sm text-foreground">
          {details.join(' ')}
        </p>
      ) : (
        <Alert variant={stopped === 'stopped' ? 'default' : 'destructive'}>
          <AlertTitle>{t.stopped[stopped]}</AlertTitle>
          <AlertDescription>{details.join(' ')}</AlertDescription>
        </Alert>
      )}
      {progress.skipped.length > 0 && (
        <p className="m-0 text-[13px] text-muted-foreground">
          {t.skipped(progress.skipped.length)}
        </p>
      )}
      {progress.files.omitted > 0 && (
        <p className="m-0 text-[13px] text-muted-foreground">
          {t.filesOmitted(progress.files.omitted)}
        </p>
      )}
    </section>
  )
}
