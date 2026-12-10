// "Test these conventions", on a configuration's page (behind `convention-evals`), read only: a
// test is planned and started through the assistant, which the button opens with this
// configuration in its context and a message ready to send; here, the owner's verdicts over time
// (`eval-trend.tsx`), a run as it goes then its results (`agent-config-eval-run.tsx`), the past
// runs and the kept tasks. Nothing shows while the flag is off, or while the server cannot run
// tests (its routes answer 404).
import { FlaskConicalIcon, SparklesIcon } from 'lucide-react'
import * as React from 'react'

import { EvalRunView } from '@/agent-configs/agent-config-eval-run'
import { isNotFound } from '@/agent-configs/catalog'
import { useEvalFormat } from '@/agent-configs/eval-format'
import { ReportRuleLabel, TaskSentences } from '@/agent-configs/eval-report'
import { RunStatus } from '@/agent-configs/eval-run-status'
import { EvalTrend } from '@/agent-configs/eval-trend'
import { useAutoOffered } from '@/assistant/use-subject'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { RelativeTime } from '@/components/ui/relative-time'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import type { RulePack } from '@/lib/agent-configs'
import { useCreateConversation } from '@/lib/assistant'
import { OWN_RULE_SLOT } from '@/lib/assistant-actions'
import { useAssistant, useContextItem } from '@/lib/assistant-context'
import { addItem, sameItem } from '@/lib/assistant-subject'
import { getErrorMessage } from '@/lib/client'
import { activeRunId } from '@/lib/convention-eval-results'
import { useEvalRun, useEvalRuns, useEvalTrend, useKeptTasks } from '@/lib/convention-evals'
import { type TrendRow, trendRows } from '@/lib/convention-trend'
import { useFeature } from '@/lib/feature-flags'
import { useCoreloomI18n } from '@/lib/i18n'
import { useStoredProvider } from '@/lib/llm-provider'
import { useT } from '@/lib/locale'

const HEADING_CLASS =
  'm-0 text-[15px] font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring'

/**
 * The section, or nothing while the flag is off. `run` is a run to show at once (a link of the
 * assistant's card, `?run=<id>`).
 */
export function AgentConfigEvals({
  configId,
  name,
  packs,
  run,
}: {
  configId: number
  /** The configuration's name, as the assistant's context shows it. */
  name: string
  packs: RulePack[]
  run?: number
}) {
  const enabled = useFeature('convention-evals')
  if (!enabled) return null
  return <EvalsSection configId={configId} name={name} packs={packs} run={run} />
}

function EvalsSection({
  configId,
  name,
  packs,
  run,
}: {
  configId: number
  name: string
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
  // Asked here so the run's page and this list share one query.
  useEvalRun(configId, runId)
  const historyRef = React.useRef<HTMLHeadingElement>(null)
  const trend = useEvalTrend(configId)
  const tasks = useKeptTasks(configId)
  // An own rule is named by its text, which only the kept tasks give.
  const ownRuleTexts = React.useMemo(
    () =>
      new Map(
        (tasks.data?.data ?? []).flatMap(({ rule }) =>
          rule.slot === OWN_RULE_SLOT && rule.text !== null
            ? [[rule.rule, rule.text] as const]
            : [],
        ),
      ),
    [tasks.data],
  )
  // A judged run's two rates and what changed since the run before.
  const judged = React.useMemo(() => {
    const points = trend.data?.points ?? []
    const taskDone = new Map(trendRows(points, 'taskDone', null).map((row) => [row.runId, row]))
    return new Map(
      trendRows(points, 'ruleFollowed', null).map((row) => [
        row.runId,
        { ruleFollowed: row, taskDone: taskDone.get(row.runId) },
      ]),
    )
  }, [trend.data])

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
        <StartTest configId={configId} name={name} />
        <section className="flex flex-col gap-3" aria-labelledby="convention-evals-trend">
          <h3 id="convention-evals-trend" className={HEADING_CLASS}>
            {t.trend.title}
          </h3>
          <EvalTrend trend={trend} packs={packs} ownRuleTexts={ownRuleTexts} />
        </section>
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
          <EvalRunList
            runs={runs}
            judged={judged}
            selected={runId}
            onOpen={open}
            onPage={setPage}
          />
        </section>
        <section className="flex flex-col gap-3" aria-labelledby="convention-evals-tasks">
          <h3 id="convention-evals-tasks" className={HEADING_CLASS}>
            {t.kept.title}
          </h3>
          <KeptTasks tasks={tasks} packs={packs} />
        </section>
        <p className="m-0 text-[13px] text-muted-foreground">{t.caveat}</p>
      </CardContent>
    </Card>
  )
}

/**
 * Opens the assistant on a new conversation, with this configuration in its context and a
 * message asking for a test in its prompt, which the owner sends or not. Shown only where the
 * assistant can read a configuration (its "Auto").
 */
function StartTest({ configId, name }: { configId: number; name: string }) {
  const t = useT()
  const item = { kind: 'agent-config', id: configId, label: name } as const
  const { offered } = useContextItem(item)
  const { readItems, setItems, prefill } = useAssistant()
  const autoOffered = useAutoOffered(useStoredProvider())
  const create = useCreateConversation()
  if (!offered) return null
  const start = async () => {
    try {
      const { conversation } = await create.mutateAsync(t.evals.start.conversation)
      const next = addItem(readItems(), item, autoOffered)
      if (!next.some((held) => sameItem(held, item))) toast.error(t.assistant.contextFull)
      setItems(next)
      prefill(conversation.id, t.evals.start.message)
    } catch (error) {
      toast.error(getErrorMessage(error, t.evals.start.failed))
    }
  }
  return (
    <div>
      <Button
        disabled={create.isPending}
        onClick={() => {
          void start()
        }}
      >
        <SparklesIcon aria-hidden />
        {t.evals.start.label}
      </Button>
    </div>
  )
}

interface RunFiguresOf {
  ruleFollowed: TrendRow
  taskDone: TrendRow | undefined
}

function EvalRunList({
  runs,
  judged,
  selected,
  onOpen,
  onPage,
}: {
  runs: ReturnType<typeof useEvalRuns>
  judged: ReadonlyMap<number, RunFiguresOf>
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
                <RelativeTime date={run.createdAt} /> · {run.model} · {t.trialCount(run.trialCount)}
                {run.costUsd !== null && ` · ${format.usd(run.costUsd)}`}
                {run.waiting > 0 && ` · ${t.toJudge(run.waiting)}`}
              </span>
              <RunFigures figures={judged.get(run.id)} />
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

/** A judged run's two rates, without and with the conventions, and what changed before it. */
function RunFigures({ figures }: { figures: RunFiguresOf | undefined }) {
  const t = useT().evals
  const format = useEvalFormat()
  if (!figures) return null
  const shown = (value: number | null | undefined) =>
    value === null || value === undefined ? t.report.notMeasured : format.rate(value)
  const { ruleFollowed, taskDone } = figures
  return (
    <>
      <span className="text-[12.5px]">
        {t.ratesText(
          { none: shown(ruleFollowed.none), full: shown(ruleFollowed.full) },
          { none: shown(taskDone?.none), full: shown(taskDone?.full) },
        )}
      </span>
      {ruleFollowed.marks.length > 0 && (
        <span className="text-[12.5px] text-muted-foreground">
          {t.trend.marksText(ruleFollowed.marks.map((mark) => t.trend.marks[mark]))}
        </span>
      )}
    </>
  )
}

const STATE_BADGE = {
  active: 'success',
  to_review: 'warning',
  rule_gone: 'secondary',
  retired: 'secondary',
} as const

/** The tasks the assistant wrote and the owner kept, each with its rule and where it stands. */
function KeptTasks({
  tasks,
  packs,
}: {
  tasks: ReturnType<typeof useKeptTasks>
  packs: RulePack[]
}) {
  const t = useT().evals
  if (tasks.isPending) return <Skeleton className="h-20 w-full" />
  if (tasks.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.kept.failed}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => void tasks.refetch()}>
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  const { data } = tasks.data
  if (data.length === 0)
    return <p className="m-0 text-[13px] text-muted-foreground">{t.kept.empty}</p>
  return (
    <ul className="m-0 flex list-none flex-col divide-y divide-border-subtle p-0">
      {data.map((task) => (
        <li key={task.id} className="flex flex-col gap-1 py-2.5">
          <span className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 text-[14px]">
              <ReportRuleLabel rule={task.rule} packs={packs} />
            </span>
            <Badge variant={STATE_BADGE[task.state]}>{t.kept.state[task.state]}</Badge>
          </span>
          <span className="text-[13px] text-muted-foreground">{task.instruction}</span>
          <TaskSentences followed={task.followed} broken={task.broken} />
        </li>
      ))}
    </ul>
  )
}
