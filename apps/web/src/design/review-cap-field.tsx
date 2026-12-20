// The cap of a requirement review session, typed by the owner before a run: shared by the
// verdicts' review and the search for rules in the code, which spend under the same cap.
import * as React from 'react'

import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { useLocale, useT } from '@/lib/locale'
import { type CapProblem, formatUsd } from '@/lib/requirement-review'
import type { ReviewEstimate } from '@/lib/requirement-verdicts'

type Messages = ReturnType<typeof useT>['requirementVerdicts']

function capError(t: Messages, problem: CapProblem | null, min: string, max: string) {
  switch (problem) {
    case 'missing':
      return t.capProblems.missing
    case 'low':
      return t.capProblems.low(min)
    case 'high':
      return t.capProblems.high(max)
    default:
      return null
  }
}

export function CapField({
  estimate,
  value,
  problem,
  disabled,
  onChange,
}: {
  /** The bounds a session's cap takes (`GET …/requirement-reviews/estimate`). */
  estimate: Pick<ReviewEstimate, 'minCapUsd' | 'maxCapUsd'>
  value: number | null
  problem: CapProblem | null
  disabled: boolean
  onChange: (value: number | null) => void
}) {
  const t = useT().requirementVerdicts
  const { locale } = useLocale()
  const id = React.useId()
  const min = formatUsd(estimate.minCapUsd, locale)
  const max = formatUsd(estimate.maxCapUsd, locale)
  const error = capError(t, problem, min, max)
  return (
    <div className="flex max-w-xs flex-col gap-1.5">
      <Label htmlFor={id}>{t.cap}</Label>
      <MoneyInput
        id={id}
        currency="USD"
        locale={locale}
        value={value}
        min={estimate.minCapUsd}
        max={estimate.maxCapUsd}
        disabled={disabled}
        onValueChange={onChange}
        aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}
        aria-invalid={error ? true : undefined}
      />
      <p id={`${id}-hint`} className="m-0 text-[13px] text-muted-foreground">
        {t.capHint(min, max)}
      </p>
      {error && (
        <p id={`${id}-error`} role="alert" className="m-0 text-[13px] text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
