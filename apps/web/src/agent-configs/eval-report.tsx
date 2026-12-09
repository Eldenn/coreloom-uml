// The report of a convention test (`report` of `GET …/evals/:runId`): per task its rule, what the
// agent was asked and what the conventions changed, by the owner's verdicts; the tasks left
// out and why; the totals; and the change since the last test of the same tasks. A banner says
// when the assistant wrote some of the tasks. The rule is also shown on the assistant's plan card.
import { useEvalFormat, useRuleTitle } from '@/agent-configs/eval-format'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DescriptionList } from '@/components/ui/description-list'
import type { RulePack } from '@/lib/agent-configs'
import { OWN_RULE_SLOT, type PlanRule } from '@/lib/assistant-actions'
import type { EvalRunDetail } from '@/lib/convention-eval-results'
import { useT } from '@/lib/locale'

type Report = EvalRunDetail['report']
export type ReportTask = Report['tasks'][number]

/** A ready-made rule by its title, an own rule by its text (or as deleted). */
export function RuleLabel({ rule, packs }: { rule: PlanRule; packs: RulePack[] }) {
  const t = useT().evals.report
  const title = useRuleTitle(packs)
  if (rule.kind === 'ready') return <>{title(rule)}</>
  return <>{rule.text === null ? t.ownRuleGone : t.ownRule(rule.text)}</>
}

/**
 * What following the task's rule and breaking it look like, when the task says: written by a
 * model, so shown as plain text only. Nothing when neither is given.
 */
export function TaskSentences({
  followed,
  broken,
}: {
  followed: string | null
  broken: string | null
}) {
  const t = useT().evals.sentences
  if (followed === null && broken === null) return null
  return (
    <DescriptionList
      layout="inline"
      items={[
        ...(followed === null ? [] : [{ term: t.followed, value: followed }]),
        ...(broken === null ? [] : [{ term: t.broken, value: broken }]),
      ]}
    />
  )
}

/** A report's rule as the card names one: an own rule is the `own` slot. */
const reportRule = ({ slot, rule, text }: ReportTask['rule']): PlanRule =>
  slot === OWN_RULE_SLOT ? { kind: 'own', text } : { kind: 'ready', slot, rule }

/** A report's or a trial's rule, named as `RuleLabel` names it. */
export function ReportRuleLabel({ rule, packs }: { rule: ReportTask['rule']; packs: RulePack[] }) {
  return <RuleLabel rule={reportRule(rule)} packs={packs} />
}

function useChangeText() {
  const t = useT().evals.report
  const format = useEvalFormat()
  const shown = (value: number | null) => (value === null ? t.notMeasured : format.change(value))
  return (delta: ReportTask['delta']) =>
    t.changeText(shown(delta.taskDone), shown(delta.ruleFollowed))
}

function ReportTaskItem({ task, packs }: { task: ReportTask; packs: RulePack[] }) {
  const t = useT().evals
  const changeText = useChangeText()
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[12.5px]">{task.id}</span>
        <Badge variant="outline">{t.report.source[task.source]}</Badge>
      </div>
      <span className="text-[13px]">
        <RuleLabel rule={reportRule(task.rule)} packs={packs} />
      </span>
      <DescriptionList
        layout="inline"
        items={[
          {
            term: t.report.instruction,
            value: <span className="whitespace-pre-wrap">{task.instruction}</span>,
          },
          { term: t.report.change, value: changeText(task.delta) },
        ]}
      />
    </li>
  )
}

export function EvalReport({
  report,
  packs,
  onOpenRun,
}: {
  report: Report
  packs: RulePack[]
  onOpenRun: (runId: number) => void
}) {
  const t = useT().evals
  const changeText = useChangeText()
  if (report.tasks.length === 0 && report.skipped.length === 0) return null
  return (
    <section className="flex flex-col gap-3" aria-labelledby="convention-eval-report">
      <h4 id="convention-eval-report" className="m-0 text-[14px] font-semibold">
        {t.report.title}
      </h4>
      {report.tasks.some((task) => task.source === 'generated') && (
        <Alert>
          <AlertTitle>{t.report.generatedTitle}</AlertTitle>
          <AlertDescription>{t.report.generatedText}</AlertDescription>
        </Alert>
      )}
      {report.previous && (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="font-medium">{t.report.previousTitle}</span>
          <span>{changeText(report.previous.delta)}</span>
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              if (report.previous) onOpenRun(report.previous.runId)
            }}
          >
            {t.report.openPrevious}
          </Button>
        </div>
      )}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {report.tasks.map((task) => (
          <ReportTaskItem
            key={`${task.source}:${task.id}:${String(task.rowId)}`}
            task={task}
            packs={packs}
          />
        ))}
      </ul>
      {report.skipped.length > 0 && (
        <div className="flex flex-col gap-1">
          <h5 className="m-0 text-[13px] font-semibold">{t.report.skippedTitle}</h5>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
            {report.skipped.map((task) => (
              <li key={task.id}>
                <span className="font-mono text-[12.5px]">{task.id}</span>
                <span className="text-muted-foreground"> · {t.report.skipped[task.state]}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="m-0 text-[13px] text-muted-foreground">
        {t.report.totals}: {t.report.totalsText(report.totals.trials, report.totals.errors)} ·{' '}
        {t.conditionName.none}:{' '}
        {t.held(report.totals.none.ruleFollowed, report.totals.none.ruleJudged)} ·{' '}
        {t.conditionName.full}:{' '}
        {t.held(report.totals.full.ruleFollowed, report.totals.full.ruleJudged)}
      </p>
    </section>
  )
}
