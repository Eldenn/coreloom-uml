// The review session a search for rules in the code runs in: opened by the owner (the request
// that clones the repository at the map's commit), shown while open with what it spent, and ended
// on demand. One session per project, shared with the verdicts: opening one ends the other.
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { CapField } from '@/design/review-cap-field'
import type { OpenRefused, RuleModules } from '@/lib/code-rule-passes'
import type { ProviderCallFailure } from '@/lib/llm-provider'
import { useLocale, useT } from '@/lib/locale'
import type { CapProblem } from '@/lib/requirement-review'
import { formatTokens, formatUsd, shortCommit } from '@/lib/requirement-review'
import type { RequirementReview, ReviewEstimate } from '@/lib/requirement-verdicts'
import { useProviderFailureText } from '@/llm/provider-failure'

/** The date prices were checked, for the reader's language. */
function useCheckedOn(checkedOn: string): string {
  const { locale } = useLocale()
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(checkedOn),
  )
}

/** Why there is no session to read in: none open, one too old, or one whose map was deleted. */
function closedReason(modules: RuleModules): 'none' | 'expired' | 'map_gone' {
  if (modules.review === null) return 'none'
  return modules.review.expired ? 'expired' : 'map_gone'
}

/**
 * Before a search: the most one module's pass may cost, the cap the session takes, who pays, and
 * the button that opens the session.
 */
export function SessionOpener({
  modules,
  estimate,
  capUsd,
  problem,
  blocked,
  opening,
  refused,
  onCapChange,
  onOpen,
}: {
  modules: RuleModules
  estimate: ReviewEstimate
  capUsd: number | null
  problem: CapProblem | null
  blocked: boolean
  opening: boolean
  refused: OpenRefused | null
  onCapChange: (value: number | null) => void
  onOpen: () => void
}) {
  const all = useT()
  const t = all.codeRules
  const v = all.requirementVerdicts
  const { locale } = useLocale()
  const checkedOn = useCheckedOn(modules.pricesCheckedOn)
  const per = modules.perCall
  const tokens = formatTokens(per.inputTokens + per.outputTokens, locale)
  const reason = closedReason(modules)
  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 max-w-prose text-sm text-foreground">{t.sessionClosed[reason]}</p>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
        <dt className="text-muted-foreground">{t.perModule}</dt>
        <dd className="m-0 text-foreground tabular-nums">
          {per.usd === null ? v.tokens(tokens) : v.usdAndTokens(formatUsd(per.usd, locale), tokens)}
        </dd>
      </dl>
      {estimate.priced ? (
        <CapField
          estimate={estimate}
          value={capUsd}
          problem={problem}
          disabled={opening}
          onChange={onCapChange}
        />
      ) : (
        <p className="m-0 text-[13px] text-muted-foreground">
          {v.capTokens(formatTokens(estimate.capTokens ?? 0, locale))}
        </p>
      )}
      <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{t.whoPays(checkedOn)}</p>
      <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{t.openText}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={opening || blocked || problem !== null} onClick={onOpen}>
          {opening && <Spinner className="text-current" />}
          {t.openSession}
        </Button>
        {opening && (
          <p role="status" className="m-0 text-[13px] text-muted-foreground">
            {t.opening}
          </p>
        )}
        {blocked && !opening && (
          <p className="m-0 text-[13px] text-muted-foreground">{t.otherRunRunning}</p>
        )}
      </div>
      {refused && <OpenRefusal refused={refused} minCapUsd={estimate.minCapUsd} />}
    </div>
  )
}

function OpenRefusal({ refused, minCapUsd }: { refused: OpenRefused; minCapUsd: number }) {
  const t = useT().codeRules
  const { locale } = useLocale()
  const failureText = useProviderFailureText()
  const failure: ProviderCallFailure | null = refused.refusal ? null : refused.failure
  const minimum =
    refused.stop === 'cap_below_call' ? t.capBelowCallMin(formatUsd(minCapUsd, locale)) : null
  return (
    <Alert variant="destructive">
      <AlertTitle>
        {refused.refusal ? t.openRefusals[refused.refusal] : t.stopped[refused.stop]}
      </AlertTitle>
      {(minimum ?? failure) && (
        <AlertDescription>{minimum ?? (failure ? failureText(failure) : null)}</AlertDescription>
      )}
    </Alert>
  )
}

/** The open session: its commit, what it spent of its cap, its passes, and how it ends. */
export function SessionBar({
  session,
  passes,
  ending,
  disabled,
  onEnd,
}: {
  session: RequirementReview
  passes: { made: number; max: number }
  ending: boolean
  disabled: boolean
  onEnd: () => void
}) {
  const all = useT()
  const t = all.codeRules
  const v = all.requirementVerdicts
  const { locale } = useLocale()
  const spent =
    session.capUsd === null
      ? v.spentTokens(
          formatTokens(
            session.tokens.input + session.tokens.cacheWrite + session.tokens.output,
            locale,
          ),
          formatTokens(session.capTokens ?? 0, locale),
        )
      : v.spent(formatUsd(session.spentUsd, locale), formatUsd(session.capUsd, locale))
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-border bg-secondary px-3 py-2">
      <div className="flex min-w-0 flex-col gap-0.5 text-[13px]">
        <p className="m-0 text-foreground">
          {t.sessionOpen(shortCommit(session.commit), spent, passes.made, passes.max)}
        </p>
        <p className="m-0 text-muted-foreground">{t.sessionIdle}</p>
      </div>
      <Button variant="ghost" size="sm" disabled={disabled || ending} onClick={onEnd}>
        {ending && <Spinner />}
        {t.endSession}
      </Button>
    </div>
  )
}
