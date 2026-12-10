// The owner's verdicts over time, on a configuration's Tests tab: one point per ended test whose
// trials are judged, a line without the conventions and one with them (the cost of each test
// alone), a filter by rule, and a dashed line where the configuration, the model or the tasks
// changed from the test before. The run list says the same in words (`marksText`).
import * as React from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from 'recharts'

import { useEvalFormat, useRuleTitle } from '@/agent-configs/eval-format'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart'
import { SegmentedControl } from '@/components/ui/segmented-control'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import type { RulePack } from '@/lib/agent-configs'
import { OWN_RULE_SLOT } from '@/lib/assistant-actions'
import type { useEvalTrend } from '@/lib/convention-evals'
import { trendRows, trendRules, type TrendView } from '@/lib/convention-trend'
import { useT } from '@/lib/locale'

const VIEWS: TrendView[] = ['ruleFollowed', 'taskDone', 'cost']
const ALL_RULES = 'all'

export function EvalTrend({
  trend,
  packs,
  ownRuleTexts,
}: {
  trend: ReturnType<typeof useEvalTrend>
  packs: RulePack[]
  /** An own rule's text by its id, as the kept tasks give it. */
  ownRuleTexts: ReadonlyMap<string, string>
}) {
  const t = useT().evals
  const format = useEvalFormat()
  const title = useRuleTitle(packs)
  const [view, setView] = React.useState<TrendView>('ruleFollowed')
  const [rule, setRule] = React.useState(ALL_RULES)

  if (trend.isPending) return <Skeleton className="h-64 w-full" />
  if (trend.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.trend.failed}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => void trend.refetch()}>
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  const { points } = trend.data
  if (points.length === 0)
    return <p className="m-0 text-[13px] text-muted-foreground">{t.trend.empty}</p>

  const rules = trendRules(points)
  const ruleName = (item: { slot: string; rule: string }) =>
    item.slot === OWN_RULE_SLOT ? t.trend.ownRule(ownRuleTexts.get(item.rule) ?? null) : title(item)
  const rows = trendRows(points, view, rule === ALL_RULES ? null : rule)
  const dateOf = new Map(rows.map((row) => [row.runId, format.dateTime(row.date)]))
  // A point of a test that still has trials to judge counts only the tasks judged so far.
  const labelOf = new Map(
    rows.map((row) => [
      row.runId,
      row.waiting > 0
        ? `${format.dateTime(row.date)} · ${t.toJudge(row.waiting)}`
        : format.dateTime(row.date),
    ]),
  )
  const value = (v: number) => (view === 'cost' ? format.usd(v) : format.rate(v))
  const config = {
    none: { label: t.conditionName.none, color: 'var(--chart-2)' },
    full: {
      label: view === 'cost' ? t.trend.views.cost : t.conditionName.full,
      color: 'var(--chart-1)',
    },
  } satisfies ChartConfig

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          size="sm"
          aria-label={t.trend.view}
          value={view}
          onValueChange={(next) => {
            setView(next as TrendView)
          }}
          options={VIEWS.map((item) => ({ value: item, label: t.trend.views[item] }))}
        />
        {view !== 'cost' && rules.length > 1 && (
          <Select value={rule} onValueChange={setRule}>
            <SelectTrigger size="sm" aria-label={t.trend.rule} className="w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_RULES}>{t.trend.allRules}</SelectItem>
              {rules.map((item) => (
                <SelectItem key={item.key} value={item.key}>
                  {ruleName(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      <ChartContainer
        config={config}
        className="aspect-auto h-64 w-full"
        role="img"
        aria-label={t.trend.chartLabel(t.trend.views[view])}
      >
        <LineChart data={rows} accessibilityLayer margin={{ left: 4, right: 8, top: 20 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="runId"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={24}
            tickFormatter={(id: number) => dateOf.get(id) ?? ''}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={52}
            domain={view === 'cost' ? [0, 'auto'] : [0, 1]}
            tickFormatter={value}
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(_, payload) => {
                  const runId = (payload[0]?.payload as { runId?: number } | undefined)?.runId
                  return runId === undefined ? null : labelOf.get(runId)
                }}
                formatter={(v, name) => (
                  <span className="flex w-full justify-between gap-3">
                    <span className="text-muted-foreground">
                      {config[name as keyof typeof config].label}
                    </span>
                    <span className="font-mono text-foreground">{value(Number(v))}</span>
                  </span>
                )}
              />
            }
          />
          {rows
            .filter((row) => row.marks.length > 0)
            .map((row) => (
              <ReferenceLine
                key={row.runId}
                x={row.runId}
                strokeDasharray="3 3"
                label={{
                  value: row.marks.map((mark) => t.trend.marks[mark]).join(', '),
                  position: 'insideTopLeft',
                  className: 'fill-muted-foreground text-[11px]',
                }}
              />
            ))}
          {view !== 'cost' && (
            <Line dataKey="none" type="monotone" stroke="var(--color-none)" strokeWidth={2} />
          )}
          <Line dataKey="full" type="monotone" stroke="var(--color-full)" strokeWidth={2} />
          <ChartLegend content={<ChartLegendContent />} />
        </LineChart>
      </ChartContainer>
    </div>
  )
}
