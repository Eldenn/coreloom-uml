// One convention test: its status while it goes (asked again every few seconds), then what it
// measured, what it cost, how long it took, and its trials per task, without the conventions and
// with them side by side: what the agent did (its commands, then the work it left, both folded
// and shown as plain text: a stranger's text), the model's opinion as an aid, and the owner's
// verdict, the result. A test stopped by the cap, failed or whose output held a secret says so,
// and a leak on a saved key asks for that key to be rotated.
import { ChevronRightIcon } from 'lucide-react'
import * as React from 'react'

import { type EvalMessages, failureText, useEvalFormat } from '@/agent-configs/eval-format'
import {
  EvalReport,
  ReportRuleLabel,
  type ReportTask,
  TaskSentences,
} from '@/agent-configs/eval-report'
import { RunStatus } from '@/agent-configs/eval-run-status'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { CodeViewer } from '@/components/ui/code-viewer'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { DescriptionList } from '@/components/ui/description-list'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { RulePack } from '@/lib/agent-configs'
import {
  draftOf,
  EMPTY_DRAFT,
  type EvalRun,
  type EvalTrial,
  isRunActive,
  isSubscriptionKind,
  pairTrials,
  RULE_FOLLOWED_ANSWERS,
  runDurationMs,
  TASK_DONE_ANSWERS,
  totalTokens,
  type VerdictDraft,
  verdictStatus,
} from '@/lib/convention-eval-results'
import { type TrialVerdict, useEvalRun, useSetTrialVerdict } from '@/lib/convention-evals'
import { useT } from '@/lib/locale'
import { cn } from '@/lib/utils'

const HEADING_CLASS =
  'm-0 text-[15px] font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring'

/** The end of a run that did not finish normally: why, and what to do about a leak. */
function RunEnding({ run }: { run: EvalRun }) {
  const t = useT().evals
  if (run.status === 'leaked')
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.leakedTitle}</AlertTitle>
        <AlertDescription>
          {t.leakedText} {run.path === 'cli' && t.leakedRotate}
        </AlertDescription>
      </Alert>
    )
  if (run.status === 'cancelled')
    return (
      <Alert variant="warning">
        <AlertTitle>{t.cancelledTitle}</AlertTitle>
        <AlertDescription>{failureText(t, run.failureReason)}</AlertDescription>
      </Alert>
    )
  if (run.status === 'failed')
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.failedTitle}</AlertTitle>
        <AlertDescription>{failureText(t, run.failureReason)}</AlertDescription>
      </Alert>
    )
  return null
}

function runFacts(
  t: EvalMessages,
  format: ReturnType<typeof useEvalFormat>,
  run: EvalRun,
  durationMs: number | null,
) {
  const { tokens } = run
  return [
    {
      term: t.agent,
      value: t.agentLabel[run.agent],
      hint: run.path === 'cli' ? t.pathCli : t.pathHarness,
    },
    { term: t.model, value: run.model, hint: t.revision(run.configRevision, run.catalogVersion) },
    {
      term: isSubscriptionKind(run.providerKind) ? t.equivalentCost : t.measuredCost,
      value: run.costUsd === null ? t.noCost : format.usd(run.costUsd),
      hint: run.estimate
        ? t.estimateHint(
            t.estimateRange(format.usd(run.estimate.lowUsd), format.usd(run.estimate.highUsd)),
            format.usd(run.capUsd),
          )
        : undefined,
    },
    {
      term: t.tokens,
      value: t.tokensText({
        total: format.integer(totalTokens(tokens)),
        input: format.integer(tokens.input),
        cached: format.integer(tokens.cachedInput),
        written: format.integer(tokens.cacheWrite),
        output: format.integer(tokens.output),
      }),
    },
    { term: t.duration, value: durationMs === null ? t.notStarted : format.duration(durationMs) },
  ]
}

export function EvalRunView({
  configId,
  runId,
  packs,
  takeFocus,
  onClose,
  onOpenRun,
}: {
  configId: number
  runId: number
  packs: RulePack[]
  /** The owner opened or started this run: its heading takes the focus once it shows. */
  takeFocus: boolean
  onClose: () => void
  onOpenRun: (runId: number) => void
}) {
  const t = useT().evals
  const format = useEvalFormat()
  const detail = useEvalRun(configId, runId)
  const focusedFor = React.useRef<number | null>(null)
  const headingRef = (node: HTMLHeadingElement | null) => {
    if (!node || !takeFocus || focusedFor.current === runId) return
    focusedFor.current = runId
    node.focus()
  }

  if (detail.isPending) return <Skeleton className="h-40 w-full" />
  if (detail.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.runLoadFailed}</AlertTitle>
        <AlertDescription className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void detail.refetch()}>
            {t.retry}
          </Button>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t.close}
          </Button>
        </AlertDescription>
      </Alert>
    )

  const { run, trials } = detail.data
  const active = isRunActive(run.status)
  // While it runs, the duration is counted to the last answer, which comes every few seconds.
  const durationMs = runDurationMs(run, detail.dataUpdatedAt)
  return (
    <section
      aria-labelledby="convention-eval-run"
      className="flex flex-col gap-4 rounded-md border border-border bg-background p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="convention-eval-run" ref={headingRef} tabIndex={-1} className={HEADING_CLASS}>
          {t.runTitle(format.dateTime(run.createdAt))}
        </h3>
        <div className="flex items-center gap-2">
          <RunStatus status={run.status} />
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t.close}
          </Button>
        </div>
      </div>
      {/* Says the status as it changes, and where the results are once the run ends. */}
      <span aria-live="polite" className="sr-only">
        {active ? t.status[run.status] : t.runEnded(t.status[run.status])}
      </span>
      {active && (
        <div className="flex flex-col gap-1.5">
          <Progress
            value={run.trialCount > 0 ? (trials.length / run.trialCount) * 100 : 0}
            aria-label={t.progress(trials.length, run.trialCount)}
          />
          <span className="text-[13px] text-muted-foreground">
            {t.progress(trials.length, run.trialCount)}
          </span>
        </div>
      )}
      <RunEnding run={run} />
      <DescriptionList layout="grid" columns={2} items={runFacts(t, format, run, durationMs)} />
      <EvalTrials
        configId={configId}
        run={run}
        trials={trials}
        packs={packs}
        tasks={detail.data.report.tasks}
      />
      <EvalReport report={detail.data.report} packs={packs} onOpenRun={onOpenRun} />
    </section>
  )
}

/** Without the conventions, then with them. */
const CONDITIONS = ['none', 'full'] as const

/** A toggle group's value as one of its answers; '' (nothing pressed) is null. */
const answerOf = <T extends string>(answers: readonly T[], value: string): T | null =>
  answers.find((answer) => answer === value) ?? null

/** Per task, its trials without the conventions and with them, side by side. */
function EvalTrials({
  configId,
  run,
  trials,
  packs,
  tasks,
}: {
  configId: number
  run: EvalRun
  trials: readonly EvalTrial[]
  packs: RulePack[]
  tasks: readonly ReportTask[]
}) {
  const t = useT().evals
  const pairs = pairTrials(trials)
  return (
    <section className="flex flex-col gap-3" aria-labelledby="convention-eval-trials">
      <h4 id="convention-eval-trials" className="m-0 text-[14px] font-semibold">
        {t.trialList.title}
      </h4>
      <p className="m-0 text-[13px] text-muted-foreground">
        {t.trialList.sameModel(run.model)} {t.trialList.waiting(run.waiting)}
      </p>
      {pairs.length === 0 ? (
        <p className="m-0 text-[13px] text-muted-foreground">{t.trialList.noTrials}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-4 p-0">
          {pairs.map((pair) => {
            const task = tasks.find((item) => item.id === pair.taskId)
            const several = pair.none.length > 1 || pair.full.length > 1
            return (
              <li
                key={pair.taskId}
                className="flex flex-col gap-3 rounded-md border border-border p-3"
              >
                <div className="flex flex-col gap-1">
                  <span className="font-mono text-[12.5px]">{pair.taskId}</span>
                  <span className="text-[13px]">
                    <ReportRuleLabel
                      rule={task?.rule ?? { ...pair.rule, text: null }}
                      packs={packs}
                    />
                  </span>
                  {task && (
                    <span className="text-[13px] whitespace-pre-wrap text-muted-foreground">
                      {t.report.instruction}: {task.instruction}
                    </span>
                  )}
                  {task && <TaskSentences followed={task.followed} broken={task.broken} />}
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  {CONDITIONS.map((condition) => (
                    <div key={condition} className="flex min-w-0 flex-col gap-3">
                      <h5 className="m-0 text-[13px] font-semibold">
                        {t.conditionName[condition]}
                      </h5>
                      {pair[condition].length === 0 ? (
                        <p className="m-0 text-[13px] text-muted-foreground">
                          {t.trialList.noAttempt}
                        </p>
                      ) : (
                        pair[condition].map((trial) => (
                          <TrialView
                            key={trial.id}
                            configId={configId}
                            run={run}
                            trial={trial}
                            several={several}
                          />
                        ))
                      )}
                    </div>
                  ))}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** A long text of the trial (its commands, its work): a stranger's, folded, as plain text. */
function Folded({ label, text }: { label: string; text: string }) {
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="group self-start">
          <ChevronRightIcon
            aria-hidden
            className="transition-transform duration-fast group-data-[state=open]:rotate-90"
          />
          {label}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-1">
        <CodeViewer code={text} title={label} wrap maxHeight="24rem" />
      </CollapsibleContent>
    </Collapsible>
  )
}

function TrialView({
  configId,
  run,
  trial,
  several,
}: {
  configId: number
  run: EvalRun
  trial: EvalTrial
  /** The task has more than one attempt in a condition: each is numbered. */
  several: boolean
}) {
  const t = useT().evals
  const script = (grade: EvalTrial['success']) => {
    if (grade === null) return t.trialList.notGraded
    const known = answerOf(SCRIPT_VERDICTS, grade.verdict)
    return known === null ? grade.verdict : t.trialList.scriptVerdicts[known]
  }
  let disabledReason: string | null = null
  if (isRunActive(run.status)) disabledReason = t.verdict.runGoing
  else if (trial.output === null) disabledReason = t.verdict.nothingToJudge
  return (
    <article className="flex flex-col gap-2 rounded-md bg-secondary p-3">
      {several && (
        <span className="text-[12.5px] font-medium">{t.trialList.attempt(trial.attempt)}</span>
      )}
      {trial.errorReason !== null && (
        <p className="m-0 text-[13px] text-muted-foreground">{failureText(t, trial.errorReason)}</p>
      )}
      {(trial.success !== null || trial.compliance !== null) && (
        <p className="m-0 text-[12.5px] text-muted-foreground">
          {t.trialList.scriptVerdict}:{' '}
          {t.trialList.scriptVerdictText(script(trial.success), script(trial.compliance))}
        </p>
      )}
      {trial.output !== null && <Folded label={t.trialList.transcript} text={trial.output} />}
      {trial.work !== null && <Folded label={t.trialList.work} text={trial.work} />}
      <TrialOpinionView trial={trial} />
      <VerdictControls
        configId={configId}
        runId={run.id}
        trial={trial}
        disabledReason={disabledReason}
      />
    </article>
  )
}

const SCRIPT_VERDICTS = ['pass', 'fail', 'not-applicable'] as const

/** The model's opinion, an aid set apart from the verdict, or why there is none. */
function TrialOpinionView({ trial }: { trial: EvalTrial }) {
  const all = useT()
  const t = all.evals
  const { opinion } = trial
  const missing = () => {
    const failure = trial.opinionFailure
    if (trial.output === null) return t.opinion.nothingToRead
    if (failure === null) return t.opinion.none
    if (failure === 'aborted') return t.opinion.aborted
    if (failure === 'cap_reached') return t.reason.cap_reached
    const known = answerOf(
      Object.keys(all.llm.reasons) as (keyof typeof all.llm.reasons)[],
      failure,
    )
    return known === null ? t.opinion.none : all.llm.reasons[known]
  }
  return (
    <aside
      aria-label={t.opinion.title}
      className="flex flex-col gap-1.5 rounded-md border border-dashed border-border bg-background p-2.5 text-[13px]"
    >
      <span className="font-medium">
        {t.opinion.title}{' '}
        <span className="font-normal text-muted-foreground">· {t.opinion.hint}</span>
      </span>
      {opinion === null ? (
        <p className="m-0 text-muted-foreground">{missing()}</p>
      ) : (
        <>
          <p className="m-0">
            {t.verdict.taskDone}: {t.answers[opinion.taskDone]} · {t.verdict.ruleFollowed}:{' '}
            {t.answers[opinion.ruleFollowed]}
          </p>
          {opinion.reasons !== '' && (
            <p className="m-0 whitespace-pre-wrap text-muted-foreground">{opinion.reasons}</p>
          )}
          {opinion.evidence.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="text-[12.5px] text-muted-foreground">{t.opinion.passages}</span>
              {opinion.evidence.map((passage, index) => (
                <blockquote
                  // Passages may repeat and are never reordered.
                  key={`${String(index)}:${passage}`}
                  className="m-0 border-l-2 border-border pl-2 font-mono text-[12px] break-words whitespace-pre-wrap"
                >
                  {passage}
                </blockquote>
              ))}
            </div>
          )}
        </>
      )}
    </aside>
  )
}

/**
 * The owner's verdict: two answers chosen one after the other, sent once both are set (and again
 * when either changes), "unusable" sent at once, "clear" removing it. Never preset from the
 * opinion.
 */
function VerdictControls({
  configId,
  runId,
  trial,
  disabledReason,
}: {
  configId: number
  runId: number
  trial: EvalTrial
  /** Why the trial cannot be judged now; null when it can. */
  disabledReason: string | null
}) {
  const t = useT().evals
  const stored = trial.ownerVerdict
  const unusable = stored !== null && 'unusable' in stored
  const firstAnswer = React.useRef<HTMLDivElement>(null)
  const [draft, setDraft] = React.useState(() => draftOf(stored))
  // A verdict stored anew (saved here or elsewhere) starts the controls again from it, without
  // remounting them, so the keyboard focus stays on the answer just chosen.
  const storedKey = JSON.stringify(stored)
  const [seen, setSeen] = React.useState(storedKey)
  if (seen !== storedKey) {
    setSeen(storedKey)
    setDraft(draftOf(stored))
  }
  const save = useSetTrialVerdict(configId, runId)
  const disabled = disabledReason !== null
  const send = (verdict: TrialVerdict) => {
    // A save that fails puts the stored verdict back on screen, beside the failure.
    save.mutate({ trialId: trial.id, verdict }, { onError: () => setDraft(draftOf(stored)) })
  }
  // Any new choice clears the failure of the one before.
  const change = (next: VerdictDraft) => {
    save.reset()
    setDraft(next)
  }
  const choose = (next: VerdictDraft) => {
    change(next)
    if (next.taskDone !== null && next.ruleFollowed !== null)
      send({ taskDone: next.taskDone, ruleFollowed: next.ruleFollowed })
  }
  const partial = (draft.taskDone === null) !== (draft.ruleFollowed === null)
  const status = verdictStatus({ draft, stored, pending: save.isPending, failed: save.isError })
  const taskLabel = `trial-${String(trial.id)}-task`
  const ruleLabel = `trial-${String(trial.id)}-rule`
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className="mb-1 text-[13px] font-semibold">{t.verdict.title}</legend>
      <div ref={firstAnswer} className="flex flex-wrap items-center gap-2">
        <span id={taskLabel} className="w-28 text-[13px]">
          {t.verdict.taskDone}
        </span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-labelledby={taskLabel}
          disabled={disabled}
          value={draft.taskDone ?? ''}
          onValueChange={(value) => {
            choose({ ...draft, taskDone: answerOf(TASK_DONE_ANSWERS, value) })
          }}
        >
          {TASK_DONE_ANSWERS.map((answer) => (
            <ToggleGroupItem key={answer} value={answer}>
              {t.answers[answer]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span id={ruleLabel} className="w-28 text-[13px]">
          {t.verdict.ruleFollowed}
        </span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-labelledby={ruleLabel}
          disabled={disabled}
          value={draft.ruleFollowed ?? ''}
          onValueChange={(value) => {
            choose({ ...draft, ruleFollowed: answerOf(RULE_FOLLOWED_ANSWERS, value) })
          }}
        >
          {RULE_FOLLOWED_ANSWERS.map((answer) => (
            <ToggleGroupItem key={answer} value={answer}>
              {t.answers[answer]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          aria-pressed={unusable}
          disabled={disabled}
          onClick={() => {
            change(EMPTY_DRAFT)
            send({ unusable: true })
          }}
        >
          {t.verdict.unusable}
        </Button>
        {(stored !== null || partial) && (
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => {
              change(EMPTY_DRAFT)
              if (stored !== null) send(null)
              // This button goes once nothing is left to clear: the first answer takes the focus.
              firstAnswer.current?.querySelector('button')?.focus()
            }}
          >
            {t.verdict.clear}
          </Button>
        )}
      </div>
      <p
        className={cn(
          'm-0 text-[12.5px]',
          status === 'failed' && disabledReason === null
            ? 'text-destructive'
            : 'text-muted-foreground',
        )}
        aria-live="polite"
      >
        {disabledReason ?? t.verdict.status[status]}
      </p>
    </fieldset>
  )
}
