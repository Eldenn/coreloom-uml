// The report of a convention test (`report` of `GET …/evals/:runId`): per task its rule, what the
// agent was asked, its proof and what the conventions changed, with the graders' reasons; the
// tasks left out and why; the totals; the change since the last test of the same tasks; and a
// button that runs the same tasks again. A banner says when the assistant wrote some of the
// tasks. The proof and the rule are also shown on the assistant's plan card.
import { RotateCcwIcon } from 'lucide-react'

import { type EvalMessages, useEvalFormat, useRuleTitle } from '@/agent-configs/eval-format'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DescriptionList } from '@/components/ui/description-list'
import type { RulePack } from '@/lib/agent-configs'
import type { PlanProof, PlanRule } from '@/lib/assistant-actions'
import type { EvalRunDetail } from '@/lib/convention-eval-results'
import { useT } from '@/lib/locale'
import { cn } from '@/lib/utils'

type Report = EvalRunDetail['report']
type ReportTask = Report['tasks'][number]

/** A ready-made rule by its title, an own rule by its text (or as deleted). */
export function RuleLabel({ rule, packs }: { rule: PlanRule; packs: RulePack[] }) {
  const t = useT().evals.report
  const title = useRuleTitle(packs)
  if (rule.kind === 'ready') return <>{title(rule)}</>
  return <>{rule.text === null ? t.ownRuleGone : t.ownRule(rule.text)}</>
}

/** A report's rule as the card names one: an own rule is the `own` slot. */
const reportRule = ({ slot, rule, text }: ReportTask['rule']): PlanRule =>
  slot === 'own' ? { kind: 'own', text } : { kind: 'ready', slot, rule }

function verdictName(t: EvalMessages['proof'], verdict: string): string {
  return Object.hasOwn(t.verdicts, verdict)
    ? t.verdicts[verdict as keyof typeof t.verdicts]
    : verdict
}

/** Whether a proof held, why not, and each solution's verdicts. */
export function ProofVerdicts({ proof }: { proof: PlanProof | null }) {
  const t = useT().evals.proof
  if (!proof) return <span className="text-muted-foreground">{t.none}</span>
  const name = (verdict: string) => verdictName(t, verdict)
  const problem = proof.problem
  return (
    <span className="flex flex-col gap-1">
      <span className={cn('font-medium', proof.holds ? 'text-success' : 'text-destructive')}>
        {proof.holds ? t.held : t.failed}
      </span>
      {problem !== null && Object.hasOwn(t.problem, problem) && (
        <span>{t.problem[problem as keyof typeof t.problem]}</span>
      )}
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[13px]">
        {(['reference', 'violation'] as const).map((solution) => {
          const grades = proof[solution]
          return (
            grades && (
              <li key={solution}>
                <span className="text-muted-foreground">{t.rows[solution]}: </span>
                {t.grades(name(grades.success.verdict), name(grades.compliance.verdict))}
              </li>
            )
          )
        })}
        {proof.untouched !== null && (
          <li>
            <span className="text-muted-foreground">{t.rows.untouched}: </span>
            {t.untouchedGrade(name(proof.untouched))}
          </li>
        )}
      </ul>
    </span>
  )
}

function useChangeText() {
  const t = useT().evals.report
  const format = useEvalFormat()
  const shown = (value: number | null) => (value === null ? t.notMeasured : format.change(value))
  return (delta: { success: number | null; compliance: number | null }) =>
    t.changeText(shown(delta.success), shown(delta.compliance))
}

function ReportTaskItem({ task, packs }: { task: ReportTask; packs: RulePack[] }) {
  const t = useT().evals
  const changeText = useChangeText()
  const reasons = (['none', 'full'] as const).flatMap((condition) => {
    const list = task.byCondition[condition].reasons
    return list.length === 0
      ? []
      : [
          {
            term: t.report.reasons(t.conditionName[condition]),
            value: (
              <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4">
                {list.map((reason) => (
                  <li key={reason} className="break-words whitespace-pre-wrap">
                    {reason}
                  </li>
                ))}
              </ul>
            ),
          },
        ]
  })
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
          ...reasons,
          ...(task.source === 'generated'
            ? [{ term: t.report.proof, value: <ProofVerdicts proof={task.proof} /> }]
            : []),
        ]}
      />
    </li>
  )
}

export function EvalReport({
  report,
  packs,
  onOpenRun,
  onRunAgain,
}: {
  report: Report
  packs: RulePack[]
  onOpenRun: (runId: number) => void
  /** Runs the same tasks again; absent while a test cannot start. */
  onRunAgain?: (taskIds: number[]) => void
}) {
  const t = useT().evals
  const changeText = useChangeText()
  const generated = report.tasks.flatMap((task) =>
    task.source === 'generated' && task.rowId !== null ? [task.rowId] : [],
  )
  if (report.tasks.length === 0 && report.skipped.length === 0) return null
  return (
    <section className="flex flex-col gap-3" aria-labelledby="convention-eval-report">
      <h4 id="convention-eval-report" className="m-0 text-[14px] font-semibold">
        {t.report.title}
      </h4>
      {generated.length > 0 && (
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
        {t.held(report.totals.none.compliance.passed, report.totals.none.compliance.graded)} ·{' '}
        {t.conditionName.full}:{' '}
        {t.held(report.totals.full.compliance.passed, report.totals.full.compliance.graded)}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          className="w-fit"
          disabled={!onRunAgain}
          onClick={() => onRunAgain?.(generated)}
        >
          <RotateCcwIcon /> {t.report.runAgain}
        </Button>
        <span className="text-[13px] text-muted-foreground">{t.report.runAgainText}</span>
      </div>
    </section>
  )
}
