// The Design tab's line for an owner whose CI or coding agents still call diagram conformance,
// which requirement verdicts replace: shown only once the account made such a call.
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { useDeprecatedCalls } from '@/lib/deprecated-calls'
import { deprecatedCallsSummary } from '@/lib/deprecated-calls-summary'
import { useLocale, useT } from '@/lib/locale'

export function DeprecatedCallsNotice({ enabled }: { enabled: boolean }) {
  const t = useT()
  const { locale } = useLocale()
  const calls = useDeprecatedCalls(enabled)
  if (!enabled || !calls.data) return null
  const { ci, agents } = deprecatedCallsSummary(calls.data)
  if (!ci && !agents) return null
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  const day = (iso: string) => date.format(new Date(iso))
  return (
    <Alert variant="warning">
      <AlertTitle>{t.design.deprecatedCallsTitle}</AlertTitle>
      <AlertDescription>
        {ci && <p className="m-0">{t.design.deprecatedCallsCi(day(ci))}</p>}
        {agents && <p className="m-0">{t.design.deprecatedCallsAgents(day(agents))}</p>}
      </AlertDescription>
    </Alert>
  )
}
