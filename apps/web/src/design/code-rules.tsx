// "Read the code" (behind `requirement-verdicts`, with `design-records`, `code-maps` and
// `code-graph`): the owner picks the business modules of the newest code map to read and a cap, and
// starts a run. The run is a job: the Rules view reads its state and lists what it finds.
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
import {
  type RuleModule,
  type RuleModules,
  useRuleModulesForCap,
  useStartCodeRuleRun,
} from '@/lib/code-rule-passes'
import { defaultModules, passesCost, selectedModules, toggleModule } from '@/lib/code-rules'
import type { StoredProvider } from '@/lib/llm-provider'
import { useLocale, useT } from '@/lib/locale'
import { type CapProblem, formatTokens, formatUsd } from '@/lib/requirement-review'

/** "Read the code": its button and its settings. */
export function ReadCode({
  projectId,
  provider,
  active,
  blocked,
  onStarted,
}: {
  projectId: number
  provider: StoredProvider | null
  /** A run for rules waits or runs. */
  active: boolean
  /** The verdicts' review waits or runs: one run at a time per project. */
  blocked: boolean
  /** Closed after a start: its button is held, focus goes elsewhere. */
  onStarted: () => void
}) {
  const t = useT().codeRules
  const [open, setOpen] = React.useState(false)
  return (
    <RunDialog
      open={open}
      onOpenChange={setOpen}
      action={t.readCode}
      title={t.readCode}
      description={t.description}
      ready={provider !== null}
      held={active || blocked}
      onStarted={onStarted}
    >
      {provider && (
        <RunSetup
          projectId={projectId}
          provider={provider}
          blocked={blocked}
          active={active}
          onStarted={() => {
            setOpen(false)
          }}
        />
      )}
    </RunDialog>
  )
}

/** The modules to pick, what they may cost, the run's cap and the button that starts the run. */
function RunSetup({
  projectId,
  provider,
  blocked,
  active,
  onStarted,
}: {
  projectId: number
  provider: StoredProvider
  blocked: boolean
  /** A run waits or runs: nothing can be picked or started until it ends. */
  active: boolean
  onStarted: () => void
}) {
  const all = useT()
  const t = all.codeRules
  const { locale } = useLocale()
  const { modules, capUsd, problem, setCap } = useRuleModulesForCap(projectId, provider)
  const starter = useStartCodeRuleRun(projectId)
  const [picked, setPicked] = React.useState<string[] | null>(null)
  const data = modules.data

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
    starter.mutate(
      {
        moduleKeys: chosen,
        provider,
        capUsd: data.priced && capUsd !== null ? capUsd : undefined,
        locale: locale === 'fr' ? 'fr' : 'en',
      },
      { onSuccess: onStarted },
    )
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
      >
        {starter.isError && (
          <RunStartRefused
            error={starter.error}
            minCapUsd={data.minCapUsd}
            failed={t.startFailed}
            capBelowCall={t.startRefusals.cap_below_call}
          />
        )}
      </CapAndStart>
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
  children,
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
  /** Why the last start was refused. */
  children: React.ReactNode
}) {
  const t = useT().codeRules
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
      {children}
      <RunDialogFooter>
        {blocked && !held && (
          <p className="m-0 min-w-0 flex-1 text-[13px] text-muted-foreground">
            {t.otherRunRunning}
          </p>
        )}
        <Button disabled={held || blocked || disabled || problem !== null} onClick={onStart}>
          {starting && <Spinner className="text-current" />}
          {t.start}
        </Button>
      </RunDialogFooter>
    </>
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
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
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
        <span id={`${id}-details`} className="text-[12px] break-words text-muted-foreground">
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
