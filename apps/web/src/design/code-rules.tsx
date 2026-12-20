// Rules found in the code without a requirement (behind `requirement-verdicts`, with
// `design-records`, `code-maps` and `code-graph`): the owner opens the project's review session,
// picks the business modules of its map to read and sees the most it may cost, then this browser
// runs one pass of their own model per module in that session. The rules proposed live in this
// page only: each is accepted (created through the usual route, then linked to its code) or
// dismissed.
import { Link } from '@tanstack/react-router'
import { SquareIcon } from 'lucide-react'
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { type FoundRules, RuleList } from '@/design/code-rule-list'
import { SessionBar, SessionOpener } from '@/design/code-rule-session'
import { PassStatus } from '@/design/code-rule-status'
import {
  type RuleModule,
  type RuleModules,
  type RuleProposals,
  useEndRuleSession,
  useOpenRuleSession,
  useReviewSession,
  useRuleModulesForCap,
  useRulePasses,
} from '@/lib/code-rule-passes'
import {
  addRules,
  defaultModules,
  droppedRules,
  passesAffordable,
  passesCost,
  selectedModules,
  toggleModule,
} from '@/lib/code-rules'
import { type StoredProvider, useStoredProvider } from '@/lib/llm-provider'
import { useLocale, useT } from '@/lib/locale'
import { formatTokens, formatUsd } from '@/lib/requirement-review'
import type { RequirementReview, ReviewEstimate } from '@/lib/requirement-verdicts'

export function CodeRules({
  projectId,
  blocked,
  onRunningChange,
  onSessionChange,
}: {
  projectId: number
  /** Another run of the project's review session (the verdicts) is under way. */
  blocked: boolean
  onRunningChange: (running: boolean) => void
  /** Whether a search session of the project is open (even idle). */
  onSessionChange: (open: boolean) => void
}) {
  const all = useT()
  const t = all.codeRules
  const provider = useStoredProvider()
  return (
    <Card role="region" aria-labelledby="code-rules-title">
      <CardHeader>
        <CardTitle id="code-rules-title">{t.title}</CardTitle>
        <CardDescription>{t.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {provider ? (
          <RulesRunner
            projectId={projectId}
            provider={provider}
            blocked={blocked}
            onRunningChange={onRunningChange}
            onSessionChange={onSessionChange}
          />
        ) : (
          <div className="flex flex-col gap-3">
            <p className="m-0 text-sm text-muted-foreground">{t.noProvider}</p>
            <Button variant="outline" size="sm" className="w-fit" asChild>
              <Link to="/settings">{all.requirementVerdicts.openSettings}</Link>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** The rules of this page, in its state only: never a cache, a storage or a request. */
function useFoundRules() {
  const [found, setFound] = React.useState<FoundRules>(() => ({
    listed: [],
    seen: new Set(),
    leftOut: 0,
    commits: new Map(),
  }))
  const add = React.useCallback((answer: RuleProposals) => {
    setFound((before) => {
      const merged = addRules(before.listed, before.seen, answer.moduleKey, answer.proposals)
      return {
        listed: merged.listed,
        seen: merged.seen,
        leftOut: before.leftOut + droppedRules(answer.dropped) + merged.repeated,
        commits: new Map(before.commits).set(answer.moduleKey, answer.commit),
      }
    })
  }, [])
  const remove = React.useCallback((keys: ReadonlySet<string>) => {
    setFound((before) => ({
      ...before,
      listed: before.listed.filter((rule) => !keys.has(rule.key)),
    }))
  }, [])
  return { found, add, remove }
}

/** The open session the modules come from (not too old, its map still there), or null. */
function openSessionOf(modules: RuleModules | undefined) {
  const review = modules?.review ?? null
  if (review === null || review.expired || modules?.codeMapId === null) return null
  return review
}

/**
 * The passes the open session has left, and the modules a run reads: those the owner picked, else
 * every module with something to read this page has not read yet, up to those passes.
 */
function chosenModules(
  modules: RuleModules | undefined,
  open: ReturnType<typeof openSessionOf>,
  picked: string[] | null,
  answered: ReadonlySet<string>,
) {
  const left = open ? Math.max(0, open.passes.max - open.passes.made) : 0
  return { left, chosen: modules ? selectedModules(modules.modules, picked, left, answered) : [] }
}

function RulesRunner({
  projectId,
  provider,
  blocked,
  onRunningChange,
  onSessionChange,
}: {
  projectId: number
  provider: StoredProvider
  blocked: boolean
  onRunningChange: (running: boolean) => void
  onSessionChange: (open: boolean) => void
}) {
  const { locale } = useLocale()
  const { bounds, modules, capUsd, problem, setCap } = useRuleModulesForCap(projectId, provider)
  const data = modules.data
  const open = openSessionOf(data)
  const session = useReviewSession(projectId, open?.id ?? null)
  const opener = useOpenRuleSession(projectId)
  const ender = useEndRuleSession(projectId)
  const rules = useFoundRules()
  const passes = useRulePasses(projectId, rules.add)
  const [picked, setPicked] = React.useState<string[] | null>(null)
  const { left, chosen } = chosenModules(data, open, picked, passes.answered)
  // Opening a session ends the verdicts' one: it holds the project's session as a run does.
  const busy = passes.running || opener.isPending

  React.useEffect(() => {
    onRunningChange(busy)
  }, [onRunningChange, busy])
  const hasSession = open !== null
  React.useEffect(() => {
    onSessionChange(hasSession)
  }, [onSessionChange, hasSession])

  const openSession = () => {
    if (!bounds.data || problem || blocked) return
    opener.mutate({
      provider,
      capUsd: bounds.data.priced && capUsd !== null ? capUsd : undefined,
    })
  }
  const start = () => {
    if (!data || !session.data || blocked) return
    passes.run({
      provider,
      review: session.data,
      moduleKeys: chosen,
      locale: locale === 'fr' ? 'fr' : 'en',
    })
    // The next run starts again from the modules not read yet.
    setPicked(null)
  }

  return (
    <>
      <ModulesGate
        modules={data}
        bounds={bounds.data}
        failed={modules.isError || bounds.isError}
        onRetry={() => {
          void modules.refetch()
          void bounds.refetch()
        }}
      >
        {(ready, estimate) =>
          open === null ? (
            <SessionOpener
              modules={ready}
              estimate={estimate}
              capUsd={capUsd}
              problem={problem}
              blocked={blocked}
              opening={opener.isPending}
              refused={opener.data ?? null}
              onCapChange={setCap}
              onOpen={openSession}
            />
          ) : (
            <SearchSetup
              modules={ready}
              passes={open.passes}
              session={session.data}
              picked={chosen}
              answered={passes.answered}
              left={left}
              running={passes.running}
              blocked={blocked}
              ending={ender.isPending}
              onPick={setPicked}
              onEnd={() => {
                ender.mutate(open.id)
              }}
              onStart={start}
              onStop={passes.stop}
            />
          )
        }
      </ModulesGate>
      <PassStatus
        progress={passes.progress}
        running={passes.running}
        modules={data?.modules ?? []}
      />
      {(rules.found.listed.length > 0 || passes.progress.passed > 0) && (
        <RuleList
          projectId={projectId}
          modules={data?.modules ?? []}
          found={rules.found}
          running={passes.running}
          onRemove={rules.remove}
        />
      )}
    </>
  )
}

/** The modules' and the cap's loading and their failure; else `children`. */
function ModulesGate({
  modules,
  bounds,
  failed,
  onRetry,
  children,
}: {
  modules: RuleModules | undefined
  bounds: ReviewEstimate | undefined
  failed: boolean
  onRetry: () => void
  children: (modules: RuleModules, bounds: ReviewEstimate) => React.ReactNode
}) {
  const all = useT()
  if ((modules === undefined || bounds === undefined) && failed)
    return (
      <Alert variant="destructive">
        <AlertTitle>{all.codeRules.loadFailed}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={onRetry}>
            {all.requirementVerdicts.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  if (modules === undefined || bounds === undefined) return <Skeleton className="h-32 w-full" />
  return children(modules, bounds)
}

/** In an open session: the session, the modules to pick, what they may cost, and the buttons. */
function SearchSetup({
  modules,
  passes,
  session,
  picked,
  answered,
  left,
  running,
  blocked,
  ending,
  onPick,
  onEnd,
  onStart,
  onStop,
}: {
  modules: RuleModules
  passes: { made: number; max: number }
  session: RequirementReview | undefined
  picked: readonly string[]
  answered: ReadonlySet<string>
  /** Passes the session has left. */
  left: number
  running: boolean
  blocked: boolean
  ending: boolean
  onPick: (picked: string[]) => void
  onEnd: () => void
  onStart: () => void
  onStop: () => void
}) {
  const t = useT().codeRules
  if (session === undefined) return <Skeleton className="h-32 w-full" />
  const readable = modules.modules.some((module) => module.readable)
  return (
    <div className="flex flex-col gap-4">
      <SessionBar
        session={session}
        passes={passes}
        ending={ending}
        disabled={running}
        onEnd={onEnd}
      />
      {readable ? (
        <>
          <ModulePicker
            modules={modules}
            picked={picked}
            answered={answered}
            max={left}
            disabled={running}
            onChange={onPick}
          />
          <Figures
            modules={modules}
            count={picked.length}
            affordable={passesAffordable(session, modules.perCall)}
          />
          <RunButtons
            running={running}
            blocked={blocked}
            disabled={picked.length === 0}
            onStart={onStart}
            onStop={onStop}
          />
        </>
      ) : (
        <p className="m-0 text-sm text-muted-foreground">{t.noModule}</p>
      )}
    </div>
  )
}

/** The modules with something to read, each a checkbox; those with nothing are only counted. */
function ModulePicker({
  modules,
  picked,
  answered,
  max,
  disabled,
  onChange,
}: {
  modules: RuleModules
  picked: readonly string[]
  /** Modules this page has read already. */
  answered: ReadonlySet<string>
  /** Modules one run may pick at most: the passes the session has left. */
  max: number
  disabled: boolean
  onChange: (picked: string[]) => void
}) {
  const t = useT().codeRules
  const id = React.useId()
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
              onChange(defaultModules(modules.modules, max, answered))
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
            read={answered.has(module.key)}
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
  read,
  disabled,
  onCheckedChange,
}: {
  module: RuleModule
  checked: boolean
  /** Already read in this page: left out of the default selection. */
  read: boolean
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
          {read && (
            <>
              {' · '}
              <Badge variant="secondary">{t.alreadyRead}</Badge>
            </>
          )}
        </span>
      </div>
    </li>
  )
}

/** The most the modules picked may cost, and how many of them the session's cap still covers. */
function Figures({
  modules,
  count,
  affordable,
}: {
  modules: RuleModules
  count: number
  /** Passes what is left of the session's cap allows at worst. */
  affordable: number
}) {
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

function RunButtons({
  running,
  blocked,
  disabled,
  onStart,
  onStop,
}: {
  running: boolean
  blocked: boolean
  disabled: boolean
  onStart: () => void
  onStop: () => void
}) {
  const t = useT().codeRules
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button disabled={running || blocked || disabled} onClick={onStart}>
        {running && <Spinner className="text-current" />}
        {t.start}
      </Button>
      {running && (
        <Button variant="outline" onClick={onStop}>
          <SquareIcon aria-hidden /> {t.stop}
        </Button>
      )}
      {blocked && !running && (
        <p className="m-0 text-[13px] text-muted-foreground">{t.otherRunRunning}</p>
      )}
    </div>
  )
}
