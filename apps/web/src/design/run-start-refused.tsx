// Why a run of the owner's model did not start: the API's refusal in words, else the provider's
// failure. One component for every kind of run; each kind brings its own two sentences.
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { TuyauError } from '@/lib/client'
import { startRefusal } from '@/lib/code-rules'
import { providerCallFailure } from '@/lib/llm-provider'
import { useLocale, useT } from '@/lib/locale'
import { formatUsd } from '@/lib/requirement-review'
import { useProviderFailureText } from '@/llm/provider-failure'

export function RunStartRefused({
  error,
  minCapUsd,
  failed,
  capBelowCall,
}: {
  error: unknown
  minCapUsd: number
  /** "The review could not start." */
  failed: string
  /** "The cap is below what one verdict may cost." */
  capBelowCall: string
}) {
  const all = useT()
  const { locale } = useLocale()
  const failureText = useProviderFailureText()
  const body =
    error instanceof TuyauError ? (error.response as { error?: { code?: unknown } }) : undefined
  const refusal = startRefusal(body?.error?.code)
  let title = failed
  let detail: string | null = null
  if (refusal === null) detail = failureText(providerCallFailure(error))
  else if (refusal === 'run_in_progress') title = all.aiRuns.runInProgress
  else if (refusal === 'nothing_to_judge') title = all.requirementVerdicts.nothingToJudge
  else if (refusal === 'cap_below_call') {
    title = capBelowCall
    detail = all.requirementVerdicts.capBelowCallMin(formatUsd(minCapUsd, locale))
  } else title = all.aiRuns.outcomes[refusal]
  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      {detail && <AlertDescription>{detail}</AlertDescription>}
    </Alert>
  )
}
