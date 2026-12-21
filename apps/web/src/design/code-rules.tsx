// Rules found in the code without a requirement (behind `requirement-verdicts`, with
// `design-records`, `code-maps` and `code-graph`): the owner picks the business modules of the
// newest code map to read and a cap, and starts a run. The run is a job: this page only reads its
// state, so it can be left and found again. What the run finds is stored by the API and listed
// below until the owner accepts it (it becomes a requirement) or deletes it.
import { Link } from '@tanstack/react-router'
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { AiRunProgress } from '@/design/ai-run-progress'
import { RuleList } from '@/design/code-rule-list'
import { CapField } from '@/design/review-cap-field'
import { isActiveRun, useAiRuns } from '@/lib/ai-runs'
import { TuyauError } from '@/lib/client'
import { useCodeMaps } from '@/lib/code-maps'
import {
  type RuleModule,
  type RuleModules,
  useCodeRuleProposals,
  useRuleModulesForCap,
  useStartCodeRuleRun,
} from '@/lib/code-rule-passes'
import {
  defaultModules,
  passesCost,
  selectedModules,
  startRefusal,
  toggleModule,
} from '@/lib/code-rules'
import { providerCallFailure, type StoredProvider, useStoredProvider } from '@/lib/llm-provider'
import { useLocale, useT } from '@/lib/locale'
import { type CapProblem, formatTokens, formatUsd } from '@/lib/requirement-review'
import { useProviderFailureText } from '@/llm/provider-failure'

export function CodeRules({
  projectId,
  blocked,
  onRunningChange,
}: {
  projectId: number
  /** The verdicts' review is under way in this page: both read in the project's one sandbox. */
  blocked: boolean
  /** Whether a run for rules waits or runs. */
  onRunningChange: (running: boolean) => void
}) {
  const all = useT()
  const t = all.codeRules
  const provider = useStoredProvider()
  const runs = useAiRuns(projectId, 'code_rules')
  const proposals = useCodeRuleProposals(projectId)
  const maps = useCodeMaps(projectId)
  const [modules, setModules] = React.useState<readonly RuleModule[]>([])
  const latest = runs.data?.data.at(0)
  const active = isActiveRun(latest)
  React.useEffect(() => {
    onRunningChange(active)
  }, [onRunningChange, active])
  const newest = maps.data?.find((map) => map.status === 'ready')
  return (
    <Card role="region" aria-labelledby="code-rules-title">
      <CardHeader>
        <CardTitle id="code-rules-title">{t.title}</CardTitle>
        <CardDescription>{t.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {provider ? (
          <RunSetup
            projectId={projectId}
            provider={provider}
            blocked={blocked}
            active={active}
            onModules={setModules}
          />
        ) : (
          <div className="flex flex-col gap-3">
            <p className="m-0 text-sm text-muted-foreground">{t.noProvider}</p>
            <Button variant="outline" size="sm" className="w-fit" asChild>
              <Link to="/settings">{all.requirementVerdicts.openSettings}</Link>
            </Button>
          </div>
        )}
        {/* The last run and what was found stay readable whatever the provider set now. */}
        {latest && <AiRunProgress run={latest} label={t.progressLabel} />}
        {proposals.data && (proposals.data.length > 0 || latest !== undefined) && (
          <RuleList
            projectId={projectId}
            modules={modules}
            proposals={proposals.data}
            newestCommit={newest?.commitSha ?? null}
          />
        )}
      </CardContent>
    </Card>
  )
}

/** The modules to pick, what they may cost, the run's cap and the button that starts the run. */
function RunSetup({
  projectId,
  provider,
  blocked,
  active,
  onModules,
}: {
  projectId: number
  provider: StoredProvider
  blocked: boolean
  /** A run waits or runs: nothing can be picked or started until it ends. */
  active: boolean
  /** The modules read, for the proposals below to be named after them. */
  onModules: (modules: readonly RuleModule[]) => void
}) {
  const all = useT()
  const t = all.codeRules
  const { locale } = useLocale()
  const { modules, capUsd, problem, setCap } = useRuleModulesForCap(projectId, provider)
  const starter = useStartCodeRuleRun(projectId)
  const [picked, setPicked] = React.useState<string[] | null>(null)
  const data = modules.data
  React.useEffect(() => {
    if (data) onModules(data.modules)
  }, [onModules, data])

  if (data === undefined)
    return modules.isError ? (
      <Alert variant="destructive">
        <AlertTitle>{t.loadFailed}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => void modules.refetch()}>
            {all.requirementVerdicts.retry}
          </Button>
        </AlertDescription>
      </Alert>
    ) : (
      <Skeleton className="h-32 w-full" />
    )
  if (data.codeMapId === null)
    return <p className="m-0 text-sm text-muted-foreground">{all.aiRuns.outcomes.no_map}</p>
  if (!data.modules.some((module) => module.readable))
    return <p className="m-0 text-sm text-muted-foreground">{t.noModule}</p>

  const chosen = selectedModules(data.modules, picked, data.passesPerRun)
  const held = active || starter.isPending
  const start = () => {
    starter.mutate({
      moduleKeys: chosen,
      provider,
      capUsd: data.priced && capUsd !== null ? capUsd : undefined,
      locale: locale === 'fr' ? 'fr' : 'en',
    })
  }
  return (
    <div className="flex flex-col gap-4">
      <ModulePicker modules={data} picked={chosen} disabled={held} onChange={setPicked} />
      <Figures modules={data} count={chosen.length} />
      <CapAndStart
        modules={data}
        capUsd={capUsd}
        problem={problem}
        held={held}
        starting={starter.isPending}
        blocked={blocked}
        disabled={chosen.length === 0}
        onCapChange={setCap}
        onStart={start}
      />
      {starter.isError && !active && (
        <StartRefused error={starter.error} minCapUsd={data.minCapUsd} />
      )}
    </div>
  )
}

/** The run's cap, who pays, what starting does, and the button. */
function CapAndStart({
  modules,
  capUsd,
  problem,
  held,
  starting,
  blocked,
  disabled,
  onCapChange,
  onStart,
}: {
  modules: RuleModules
  capUsd: number | null
  problem: CapProblem | null
  held: boolean
  starting: boolean
  blocked: boolean
  disabled: boolean
  onCapChange: (value: number | null) => void
  onStart: () => void
}) {
  const all = useT()
  const t = all.codeRules
  const { locale } = useLocale()
  const checkedOn = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(modules.pricesCheckedOn),
  )
  return (
    <>
      {modules.priced ? (
        <CapField
          estimate={modules}
          value={capUsd}
          problem={problem}
          disabled={held}
          onChange={onCapChange}
        />
      ) : (
        <p className="m-0 text-[13px] text-muted-foreground">
          {t.capTokens(formatTokens(modules.capTokens ?? 0, locale))}
        </p>
      )}
      <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{t.whoPays(checkedOn)}</p>
      <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{t.startText}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={held || blocked || disabled || problem !== null} onClick={onStart}>
          {starting && <Spinner className="text-current" />}
          {t.start}
        </Button>
        {blocked && !held && (
          <p className="m-0 text-[13px] text-muted-foreground">{t.otherRunRunning}</p>
        )}
      </div>
    </>
  )
}

/** Why the run did not start: the API's refusal in words, else the provider's failure. */
function StartRefused({ error, minCapUsd }: { error: unknown; minCapUsd: number }) {
  const all = useT()
  const t = all.codeRules
  const { locale } = useLocale()
  const failureText = useProviderFailureText()
  const body =
    error instanceof TuyauError ? (error.response as { error?: { code?: unknown } }) : undefined
  const refusal = startRefusal(body?.error?.code)
  let title = t.startFailed
  let detail: string | null = null
  if (refusal === null) detail = failureText(providerCallFailure(error))
  else if (refusal === 'run_in_progress') title = t.startRefusals.run_in_progress
  else if (refusal === 'cap_below_call') {
    title = t.startRefusals.cap_below_call
    detail = t.capBelowCallMin(formatUsd(minCapUsd, locale))
  } else title = all.aiRuns.outcomes[refusal]
  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      {detail && <AlertDescription>{detail}</AlertDescription>}
    </Alert>
  )
}

/** The modules with something to read, each a checkbox; those with nothing are only counted. */
function ModulePicker({
  modules,
  picked,
  disabled,
  onChange,
}: {
  modules: RuleModules
  picked: readonly string[]
  disabled: boolean
  onChange: (picked: string[]) => void
}) {
  const t = useT().codeRules
  const id = React.useId()
  // Modules one run reads at most.
  const max = modules.passesPerRun
  const readable = modules.modules.filter((module) => module.readable)
  const unreadable = modules.modules.length - readable.length
  const chosen = new Set(picked)
  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
      aria-describedby={`${id}-hint`}
    >
      <legend className="sr-only">{t.modules}</legend>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-hidden className="m-0 text-sm font-medium text-foreground">
          {t.modules}
        </p>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => {
              onChange(defaultModules(modules.modules, max))
            }}
          >
            {t.pickAll}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => {
              onChange([])
            }}
          >
            {t.pickNone}
          </Button>
        </div>
      </div>
      <p id={`${id}-hint`} className="m-0 text-[13px] text-muted-foreground">
        {t.modulesHint(max)}
        {unreadable > 0 && ` ${t.unreadable(unreadable)}`}
      </p>
      <ul className="m-0 flex max-h-72 list-none flex-col gap-2 overflow-y-auto p-0">
        {readable.map((module) => (
          <ModuleRow
            key={module.key}
            module={module}
            checked={chosen.has(module.key)}
            disabled={disabled || (!chosen.has(module.key) && chosen.size >= max)}
            onCheckedChange={(on) => {
              onChange(toggleModule(modules.modules, picked, { key: module.key, on }, max))
            }}
          />
        ))}
      </ul>
    </fieldset>
  )
}

function ModuleRow({
  module,
  checked,
  disabled,
  onCheckedChange,
}: {
  module: RuleModule
  checked: boolean
  disabled: boolean
  onCheckedChange: (on: boolean) => void
}) {
  const t = useT().codeRules
  const id = React.useId()
  return (
    <li className="flex items-start gap-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        aria-describedby={`${id}-details`}
        onCheckedChange={(value) => {
          onCheckedChange(value === true)
        }}
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        {/* Names and paths come from the repository: plain text, never a link. */}
        <Label htmlFor={id} className="break-words">
          {module.name}
        </Label>
        <span id={`${id}-details`} className="text-[12px] break-all text-muted-foreground">
          {module.path} · {t.nodes(module.nodes)}
        </span>
      </div>
    </li>
  )
}

/** The most the modules picked may cost, and how many of them the run's cap covers at worst. */
function Figures({ modules, count }: { modules: RuleModules; count: number }) {
  const affordable = modules.passesAllowed
  const t = useT().codeRules
  const v = useT().requirementVerdicts
  const { locale } = useLocale()
  const per = modules.perCall
  const total = passesCost(per, count)
  const amount = (usd: number | null, tokens: number) => {
    const counted = formatTokens(tokens, locale)
    return usd === null ? v.tokens(counted) : v.usdAndTokens(formatUsd(usd, locale), counted)
  }
  const rows: [string, string][] = [
    [t.picked, formatTokens(count, locale)],
    [t.perModule, amount(per.usd, per.inputTokens + per.outputTokens)],
    [t.total, amount(total.usd, total.tokens)],
  ]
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
      {count > 0 && (
        <p
          className={
            affordable < count
              ? 'm-0 text-[13px] text-warning'
              : 'm-0 text-[13px] text-muted-foreground'
          }
        >
          {t.capCovers(affordable, count)}
        </p>
      )}
    </>
  )
}
