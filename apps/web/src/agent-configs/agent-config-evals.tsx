// "Test these conventions", on a configuration's page (behind `convention-evals`): a test is
// planned and started through the assistant; here, the run as it goes then its results
// (`agent-config-eval-run.tsx`), and the configuration's past runs. Nothing shows while the flag
// is off, or while the server cannot run tests (its routes answer 404).
import { FlaskConicalIcon } from 'lucide-react'
import * as React from 'react'

import { EvalRunView } from '@/agent-configs/agent-config-eval-run'
import { isNotFound } from '@/agent-configs/catalog'
import { useEvalFormat } from '@/agent-configs/eval-format'
import { RunStatus } from '@/agent-configs/eval-run-status'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { RelativeTime } from '@/components/ui/relative-time'
import { Skeleton } from '@/components/ui/skeleton'
import type { RulePack } from '@/lib/agent-configs'
import { activeRunId } from '@/lib/convention-eval-results'
import { useEvalRun, useEvalRuns } from '@/lib/convention-evals'
import { useFeature } from '@/lib/feature-flags'
import { useCoreloomI18n } from '@/lib/i18n'
import { useT } from '@/lib/locale'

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
          <EvalRunList runs={runs} selected={runId} onOpen={open} onPage={setPage} />
        </section>
        <p className="m-0 text-[13px] text-muted-foreground">{t.caveat}</p>
      </CardContent>
    </Card>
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
