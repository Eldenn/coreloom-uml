// "Test these conventions", on a configuration's page (behind `convention-evals`): what a test
// would run with the provider this browser keeps, a confirmation that says what it costs (and, when
// the coding agent's own CLI runs with the saved key, that the key enters a sandbox), the run as it
// goes then its results (`agent-config-eval-run.tsx`), and the configuration's past runs. Nothing
// shows while the flag is off, or while the server cannot run tests (its routes answer 404).
import { Link } from '@tanstack/react-router'
import { FlaskConicalIcon } from 'lucide-react'
import * as React from 'react'

import { EvalRunView } from '@/agent-configs/agent-config-eval-run'
import { type EvalMessages, useEvalFormat, useRuleTitle } from '@/agent-configs/eval-format'
import { RunStatus } from '@/agent-configs/eval-run-status'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DescriptionList } from '@/components/ui/description-list'
import { RelativeTime } from '@/components/ui/relative-time'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { type RulePack, useAgentConfig } from '@/lib/agent-configs'
import { useAssistant, useContextItem } from '@/lib/assistant-context'
import { TuyauError } from '@/lib/client'
import {
  activeRunId,
  type EvalBlocker,
  evalBlocker,
  type EvalPlan,
  type EvalRunDetail,
  isRunActive,
  isSubscriptionKind,
  isUnverifiedKind,
  runAgainTaskIds,
  startFailure,
} from '@/lib/convention-eval-results'
import { useEvalPlan, useEvalRun, useEvalRuns, useStartEval } from '@/lib/convention-evals'
import { useFeature } from '@/lib/feature-flags'
import { useCoreloomI18n } from '@/lib/i18n'
import { type StoredProvider, useStoredProvider } from '@/lib/llm-provider'
import { useT } from '@/lib/locale'

const isNotFound = (error: unknown) => error instanceof TuyauError && error.status === 404

const HEADING_CLASS =
  'm-0 text-[15px] font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring'

/**
 * The section, or nothing while the flag is off. `run` is a run to show at once (a link of the
 * assistant's card, `?run=<id>`).
 */
export function AgentConfigEvals({
  configId,
  packs,
  run,
}: {
  configId: number
  packs: RulePack[]
  run?: number
}) {
  const enabled = useFeature('convention-evals')
  if (!enabled) return null
  return <EvalsSection configId={configId} packs={packs} run={run} />
}

/**
 * A test of these kept tasks with the provider this browser keeps, when it can start now: the
 * same plan the confirmation reads (one query).
 */
function useStartable(configId: number, running: boolean, taskIds: readonly number[]) {
  const provider = useStoredProvider()
  const plan = useEvalPlan(configId, provider, taskIds)
  return plan.data && provider && !evalBlocker(provider, plan.data, plan.isError, running)
    ? { plan: plan.data, provider }
    : null
}

/** Whether the run shown can start again: the plan of its own kept tasks. */
function useCanRunAgain(configId: number, running: boolean, shown: EvalRunDetail | undefined) {
  return useStartable(configId, running, shown ? runAgainTaskIds(shown.report) : []) !== null
}

function EvalsSection({
  configId,
  packs,
  run,
}: {
  configId: number
  packs: RulePack[]
  run?: number
}) {
  const t = useT().evals
  const [page, setPage] = React.useState(1)
  // `undefined` until the owner opens or closes a run: the run still going, if any, shows then.
  const [picked, setPicked] = React.useState<number | null | undefined>(run)
  // The run whose heading takes the focus: one the owner opened or started, never one shown alone.
  const [focusRun, setFocusRun] = React.useState<number | null>(run ?? null)
  // A link followed while the page is open shows its run too.
  const [linked, setLinked] = React.useState(run)
  // The kept tasks of a run the owner asked to run again, while the confirmation is open.
  const [rerun, setRerun] = React.useState<number[] | null>(null)
  const runs = useEvalRuns(configId, page)
  const going = activeRunId(runs.data?.data ?? [])
  const open = (id: number) => {
    setPicked(id)
    setFocusRun(id)
  }
  if (run !== linked) {
    setLinked(run)
    if (run !== undefined) open(run)
  }
  // A run started before a reload comes back once, and stays shown when it ends.
  if (picked === undefined && going !== null) setPicked(going)
  const runId = picked ?? null
  const shown = useEvalRun(configId, runId)
  const running = going !== null || (shown.data !== undefined && isRunActive(shown.data.run.status))
  const canRunAgain = useCanRunAgain(configId, running, shown.data)
  const historyRef = React.useRef<HTMLHeadingElement>(null)

  // The server cannot run tests (no sandbox service): the section stays hidden.
  if (runs.isError && isNotFound(runs.error)) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FlaskConicalIcon aria-hidden className="size-4" />
          {t.title}
        </CardTitle>
        <CardDescription>{t.intro}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <EvalPlanBlock
          configId={configId}
          packs={packs}
          running={running}
          onStarted={open}
          rerun={rerun}
          onRerunClosed={() => {
            setRerun(null)
          }}
        />
        {runId !== null && (
          <EvalRunView
            configId={configId}
            runId={runId}
            packs={packs}
            takeFocus={focusRun === runId}
            onClose={() => {
              setPicked(null)
              historyRef.current?.focus()
            }}
            onOpenRun={open}
            onRunAgain={canRunAgain ? setRerun : undefined}
          />
        )}
        <section className="flex flex-col gap-3" aria-labelledby="convention-evals-history">
          <h3
            id="convention-evals-history"
            ref={historyRef}
            tabIndex={-1}
            className={HEADING_CLASS}
          >
            {t.history}
          </h3>
          <EvalRunList runs={runs} selected={runId} onOpen={open} onPage={setPage} />
        </section>
        <p className="m-0 text-[13px] text-muted-foreground">{t.caveat}</p>
      </CardContent>
    </Card>
  )
}

/** Why a test cannot start, in words, and whether the settings can fix it. */
function blockerText(t: EvalMessages, blocker: EvalBlocker): { text: string; settings: boolean } {
  if (blocker.kind === 'no-provider') return { text: t.noProvider, settings: true }
  if (blocker.kind === 'provider-unavailable')
    return { text: t.providerUnavailable, settings: true }
  if (blocker.kind === 'busy') return { text: t.busy, settings: false }
  switch (blocker.refusal) {
    case 'no_testable_rule':
    case 'over_cap':
      return { text: t.refusal[blocker.refusal], settings: false }
    default:
      return { text: t.refusal[blocker.refusal], settings: true }
  }
}

function BlockerNotice({ id, blocker }: { id: string; blocker: EvalBlocker }) {
  const t = useT().evals
  const { text, settings } = blockerText(t, blocker)
  return (
    <Alert variant={blocker.kind === 'busy' ? 'default' : 'warning'}>
      <AlertDescription className="flex flex-col gap-2">
        <span id={id}>{text}</span>
        {settings && (
          <Button variant="outline" size="sm" className="w-fit" asChild>
            <Link to="/settings">{t.openSettings}</Link>
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}

/** A run's kept tasks to start again (its report's button), and the end of that confirmation. */
interface Rerun {
  rerun: number[] | null
  onRerunClosed: () => void
}

/** A run started again, as its own plan says it would run: confirmed apart from a new test. */
interface RerunReady {
  rerun: { plan: EvalPlan; provider: StoredProvider; taskIds: number[] } | null
  onRerunClosed: () => void
}

function EvalPlanBlock({
  configId,
  packs,
  running,
  onStarted,
  rerun,
  onRerunClosed,
}: {
  configId: number
  packs: RulePack[]
  running: boolean
  onStarted: (runId: number) => void
} & Rerun) {
  const t = useT().evals
  const provider = useStoredProvider()
  // The kept tasks of the assistant come with the plan: the test that starts here runs them too.
  const base = useEvalPlan(configId, provider)
  const kept = base.data?.keptTaskIds ?? []
  const withKept = useEvalPlan(configId, provider, kept)
  const plan = kept.length > 0 ? withKept : base
  const rerunReady = useStartable(configId, running, rerun ?? [])

  if (provider && plan.isPending)
    return (
      <div className="flex flex-col gap-2" role="status">
        <span className="text-[13px] text-muted-foreground">{t.loading}</span>
        <Skeleton className="h-32 w-full" />
      </div>
    )
  if (plan.isError && !isNotFound(plan.error))
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.planFailed}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => void plan.refetch()}>
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  return (
    <PlanReady
      configId={configId}
      packs={packs}
      provider={provider}
      plan={plan.data}
      blocker={evalBlocker(provider, plan.data ?? null, plan.isError, running)}
      onStarted={onStarted}
      rerun={rerun && rerunReady && { ...rerunReady, taskIds: rerun }}
      onRerunClosed={onRerunClosed}
    />
  )
}

/**
 * The plan as it stands: what would run, why it cannot, and the button that starts it. A run
 * started again from its report goes through the same confirmation, with its kept tasks.
 */
function PlanReady({
  configId,
  packs,
  provider,
  plan,
  blocker,
  onStarted,
  rerun,
  onRerunClosed,
}: {
  configId: number
  packs: RulePack[]
  provider: StoredProvider | null
  plan: EvalPlan | undefined
  blocker: EvalBlocker | null
  onStarted: (runId: number) => void
} & RerunReady) {
  const t = useT().evals
  const [confirming, setConfirming] = React.useState(false)
  const blockerId = React.useId()
  const ready = plan && provider && !blocker ? { plan, provider } : null
  // Nothing to test yet: no figure of an empty plan, only where the tests come from.
  const nothing = blocker?.kind === 'refused' && blocker.refusal === 'no_testable_rule'
  return (
    <div className="flex flex-col gap-4">
      {nothing ? (
        <NothingToTest configId={configId} />
      ) : (
        <>
          {plan && provider && <PlanDetails plan={plan} provider={provider} packs={packs} />}
          {blocker && <BlockerNotice id={blockerId} blocker={blocker} />}
          {ready && isUnverifiedKind(ready.provider.kind) && (
            <Alert variant="warning">
              <AlertDescription>{t.unverified}</AlertDescription>
            </Alert>
          )}
          <Button
            className="w-fit"
            disabled={!ready}
            aria-describedby={blocker ? blockerId : undefined}
            onClick={() => {
              setConfirming(true)
            }}
          >
            <FlaskConicalIcon /> {t.start}
          </Button>
        </>
      )}
      {ready && (
        <ConfirmStart
          configId={configId}
          open={confirming}
          onOpenChange={setConfirming}
          plan={ready.plan}
          provider={ready.provider}
          taskIds={ready.plan.keptTaskIds}
          onStarted={onStarted}
        />
      )}
      {rerun && (
        <ConfirmStart
          configId={configId}
          open
          onOpenChange={(next) => {
            if (!next) onRerunClosed()
          }}
          plan={rerun.plan}
          provider={rerun.provider}
          taskIds={rerun.taskIds}
          onStarted={onStarted}
        />
      )}
    </div>
  )
}

/**
 * No kept task and no ready-made rule with a task of its own: the assistant designs the tests.
 * The button puts these conventions in its context and opens it, when it can take them.
 */
function NothingToTest({ configId }: { configId: number }) {
  const t = useT().evals
  const name = useAgentConfig(configId).data?.config.name ?? ''
  const item = useContextItem({ kind: 'agent-config', id: configId, label: name })
  const { setOpen } = useAssistant()
  return (
    <Alert>
      <AlertDescription className="flex flex-col gap-2">
        <span>{t.nothingToTest}</span>
        {item.offered && (
          <Button
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={() => {
              if (item.held) setOpen(true)
              else item.toggle()
            }}
          >
            {t.askAssistant}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}

function costRange(t: EvalMessages, usd: (value: number) => string, plan: EvalPlan) {
  return plan.estimate
    ? t.estimateRange(usd(plan.estimate.lowUsd), usd(plan.estimate.highUsd))
    : null
}

function PlanDetails({
  plan,
  provider,
  packs,
}: {
  plan: EvalPlan
  provider: StoredProvider
  packs: RulePack[]
}) {
  const t = useT().evals
  const format = useEvalFormat()
  const ruleTitle = useRuleTitle(packs)
  const range = costRange(t, format.usd, plan)
  return (
    <DescriptionList
      layout="inline"
      items={[
        {
          term: t.agent,
          value: (
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{t.agentLabel[plan.agent]}</span>
              <Badge variant="outline">{provider.model}</Badge>
            </span>
          ),
          hint: plan.path === 'cli' ? t.pathCli : t.pathHarness,
        },
        {
          term: t.rules,
          value:
            plan.rules.length > 0 ? (
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {plan.rules.map((rule) => (
                  <li key={`${rule.slot}:${rule.rule}`}>{ruleTitle(rule)}</li>
                ))}
              </ul>
            ) : (
              t.noRules
            ),
        },
        {
          term: t.trials,
          value: t.trialsText(
            plan.trials,
            plan.tasks.length,
            plan.conditions.length,
            plan.attempts,
          ),
        },
        {
          term: t.estimate,
          value: range ?? t.estimateNone,
          hint: (
            <>
              {t.pricesCheckedOn(format.day(plan.pricesCheckedOn))}
              {isSubscriptionKind(provider.kind) && ` ${t.subscriptionCost}`}
            </>
          ),
        },
        {
          term: t.cap,
          value: plan.estimate
            ? t.capUsd(format.usd(plan.capUsd))
            : t.capTokens(format.integer(plan.maxTokens)),
        },
      ]}
    />
  )
}

/** Why the API refused to start the test, in words. */
function startFailureText(t: EvalMessages, error: unknown): string {
  const failure =
    error instanceof TuyauError
      ? startFailure(error.status, error.response)
      : startFailure(undefined, null)
  if (failure.kind === 'busy') return t.busy
  // The plan said which rules are testable already: a start refused for it reads as a failure.
  if (failure.kind === 'refused' && failure.refusal && failure.refusal !== 'no_testable_rule')
    return t.refusal[failure.refusal]
  return t.startFailed
}

function ConfirmStart({
  configId,
  open,
  onOpenChange,
  plan,
  provider,
  taskIds,
  onStarted,
}: {
  configId: number
  open: boolean
  onOpenChange: (open: boolean) => void
  plan: EvalPlan
  provider: StoredProvider
  /** The assistant's kept tasks it runs too, which the plan counts. */
  taskIds: number[]
  onStarted: (runId: number) => void
}) {
  const t = useT().evals
  const format = useEvalFormat()
  const start = useStartEval(configId)
  const range = costRange(t, format.usd, plan)
  const cost = range
    ? t.confirmCost(range, format.usd(plan.capUsd))
    : t.confirmTokens(format.integer(plan.maxTokens))

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (start.isPending) return
        if (!next) start.reset()
        onOpenChange(next)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t.confirmTitle}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2">
              <p className="m-0">
                {cost}
                {isSubscriptionKind(provider.kind) && ` ${t.subscriptionCost}`}
              </p>
              {taskIds.length > 0 && (
                <p className="m-0">{t.confirmAssistantTasks(taskIds.length)}</p>
              )}
              <p className="m-0">{plan.path === 'cli' ? t.confirmKey : t.confirmHarness}</p>
              <p className="m-0">{t.confirmDuration}</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {start.isError && (
          <Alert variant="destructive">
            <AlertDescription>{startFailureText(t, start.error)}</AlertDescription>
          </Alert>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={start.isPending}>{t.cancel}</AlertDialogCancel>
          <AlertDialogAction
            disabled={start.isPending}
            aria-busy={start.isPending || undefined}
            onClick={(event) => {
              // The dialog stays open until the API answers, to say why it refused.
              event.preventDefault()
              start.mutate(
                { provider, taskIds },
                {
                  onSuccess: ({ runId }) => {
                    toast.success(t.started)
                    onOpenChange(false)
                    start.reset()
                    onStarted(runId)
                  },
                },
              )
            }}
          >
            {start.isPending && <Spinner />}
            {t.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function EvalRunList({
  runs,
  selected,
  onOpen,
  onPage,
}: {
  runs: ReturnType<typeof useEvalRuns>
  selected: number | null
  onOpen: (runId: number) => void
  onPage: (page: number) => void
}) {
  const t = useT().evals
  const pagination = useCoreloomI18n().messages.pagination
  const format = useEvalFormat()

  if (runs.isPending) return <Skeleton className="h-20 w-full" />
  if (runs.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.historyFailed}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => void runs.refetch()}>
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  const { data, meta } = runs.data
  if (data.length === 0)
    return <p className="m-0 text-[13px] text-muted-foreground">{t.historyEmpty}</p>
  return (
    <div className="flex flex-col gap-3">
      <ul className="m-0 flex list-none flex-col divide-y divide-border-subtle p-0">
        {data.map((run) => (
          <li key={run.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <RunStatus status={run.status} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[14px]">{t.agentLabel[run.agent]}</span>
              <span className="text-[12.5px] text-muted-foreground">
                <RelativeTime date={run.createdAt} /> · {run.model}
                {run.costUsd !== null && ` · ${format.usd(run.costUsd)}`}
              </span>
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={selected === run.id}
              aria-label={t.openRun(t.runTitle(format.dateTime(run.createdAt)))}
              onClick={() => {
                onOpen(run.id)
              }}
            >
              {selected === run.id ? t.opened : t.open}
            </Button>
          </li>
        ))}
      </ul>
      {meta.lastPage > 1 && (
        <nav aria-label={pagination.label} className="flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={meta.page <= 1}
            onClick={() => {
              onPage(meta.page - 1)
            }}
          >
            {pagination.previous}
          </Button>
          <span className="text-[13px] text-muted-foreground">
            {t.page(meta.page, meta.lastPage)}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={meta.page >= meta.lastPage}
            onClick={() => {
              onPage(meta.page + 1)
            }}
          >
            {pagination.next}
          </Button>
        </nav>
      )}
    </div>
  )
}
