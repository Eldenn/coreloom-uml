// One action the assistant proposed on the account's work (a project, an architecture, agent
// conventions): what it would do, the owner's answer while it is pending, then how it ended, with
// a link to what it made or changed. Nothing is applied before the owner accepts.
import { Link } from '@tanstack/react-router'
import * as React from 'react'

import { useEvalFormat } from '@/agent-configs/eval-format'
import { RuleLabel, TaskSentences } from '@/agent-configs/eval-report'
import { AnswerButtons, ProposalCard } from '@/assistant/assistant-change-card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CodeViewer } from '@/components/ui/code-viewer'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { ScrollArea } from '@/components/ui/scroll-area'
import { toast } from '@/components/ui/sonner'
import { useRulePacks } from '@/lib/agent-configs'
import { useRolePresets } from '@/lib/agent-roles'
import { type AssistantAction, useActionAnswer } from '@/lib/assistant'
import {
  actionDomain,
  actionImpact,
  type ActionRowLabel,
  actionRows,
  type ConventionPlan,
  conventionPlan,
  type ConventionRun,
  conventionRun,
} from '@/lib/assistant-actions'
import { getErrorMessage, TuyauError } from '@/lib/client'
import { useCoreloomI18n } from '@/lib/i18n'
import { useT } from '@/lib/locale'
import { cn } from '@/lib/utils'

const LINK =
  'w-fit text-[13px] text-primary-text underline underline-offset-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring'

/** Whether the server kept the action pending because it no longer did what its card said. */
function wasChanged(error: unknown): boolean {
  if (!(error instanceof TuyauError)) return false
  const body = error.response as { error?: { code?: string } } | undefined
  return body?.error?.code === 'changed'
}

/** The page of what an accepted action made or changed: the project's Conventions, Code or Design tab for theirs. */
function ResultLink({
  result,
  tab,
  input,
}: {
  result: NonNullable<AssistantAction['result']>
  tab: 'agents' | 'code' | 'design' | null
  input: Record<string, unknown>
}) {
  const t = useT().assistant.actionOpen
  // A convention test is shown on the page of its configuration, the action's `agentConfigId`.
  if (result.kind === 'convention_eval_run')
    return typeof input.agentConfigId === 'number' ? (
      <Link
        to="/agent-configs/$id"
        params={{ id: input.agentConfigId }}
        search={{ run: result.id }}
        className={LINK}
      >
        {t.convention_eval_run}
      </Link>
    ) : null
  if (result.kind === 'project' && tab)
    return (
      <Link
        to="/projects/$projectId"
        params={{ projectId: result.id }}
        search={{ tab }}
        className={LINK}
      >
        {t[tab === 'agents' ? 'agent-config' : tab]}
      </Link>
    )
  if (result.kind === 'project')
    return (
      <Link to="/projects/$projectId" params={{ projectId: result.id }} className={LINK}>
        {t.project}
      </Link>
    )
  if (result.kind === 'architecture')
    return (
      <Link to="/architectures/$id" params={{ id: result.id }} className={LINK}>
        {t.architecture}
      </Link>
    )
  return (
    <Link to="/agent-configs/$id" params={{ id: result.id }} className={LINK}>
      {t['agent-config']}
    </Link>
  )
}

/**
 * How a card shows a row's value: a visibility, a right, a follow, a finding's resolution or a
 * preset by its localized or full name, an empty scope as the whole repository and an empty
 * branch as the default one.
 */
function useShownValue(action: AssistantAction) {
  const t = useT()
  const i18n = useCoreloomI18n().messages
  const names: Partial<Record<ActionRowLabel, Record<string, string>>> = {
    visibility: i18n.diagramCard.visibility,
    follow: t.assistant.actionFollow,
    resolution: { open: t.assistant.actionResolutionOpen, ...i18n.findingCard.resolved },
    category: t.design.categories,
    priority: t.design.priorities,
    status: t.design.statuses,
  }
  const empty: Partial<Record<ActionRowLabel, string>> = {
    scope: t.assistant.actionWholeRepository,
    branch: t.assistant.actionDefaultBranch,
    project: t.assistant.actionOutsideProject,
    conventions: t.assistant.actionNoConventions,
    readyRule: t.assistant.actionWholeSlot,
    tasks: t.assistant.actionAllTasks,
  }
  const rights: Record<string, string> = t.roles.rightNames
  const presets = useRolePresets(action.name === 'add_role_from_preset').data
  const named = (known: Record<string, string>, value: string) =>
    Object.hasOwn(known, value) ? known[value] : value
  return (label: ActionRowLabel, value: string): string => {
    const known = names[label]
    if (known) return named(known, value)
    if (label === 'rights')
      return value
        .split(', ')
        .map((right) => named(rights, right))
        .join(', ')
    if (value === '' && empty[label] !== undefined) return empty[label]
    // A field the action empties.
    if (value === '') return t.assistant.actionNone
    if (label === 'preset') return presets?.find((item) => item.slug === value)?.name ?? value
    return value
  }
}

/** What the action would do, line by line, then what goes with it. */
function ActionDetails({ action }: { action: AssistantAction }) {
  const t = useT().assistant
  const shown = useShownValue(action)
  const impact = actionImpact(action.impact)
  // Deleting conventions leaves its projects without any: they are not deleted with it.
  const left = action.impact?.projects ?? 0
  const projects =
    action.projects?.map(({ name }) => name).join(', ') ??
    (left > 0 ? t.actionProjectCount(left) : null)
  // A new generation drops the oldest ones: nothing is deleted with it.
  const impactLabel = DROPS.has(action.name) ? t.actionDroppedLabel : t.actionImpactLabel
  // The links can be many, and none is cut: the list scrolls.
  const scrolls = action.name === 'set_diagram_code_links'
  const list = (
    <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px] empty:hidden">
      {actionRows(action).map((row, index) => (
        // Links repeat their label.
        <React.Fragment key={`${row.label}-${String(index)}`}>
          <dt className="text-muted-foreground">{t.actionRows[row.label]}</dt>
          <dd
            className={cn(
              'm-0 min-w-0 break-words whitespace-pre-wrap text-foreground',
              // A mission can run to pages, and all of it is what the agent is told: it scrolls.
              row.label === 'mission' && 'max-h-40 overflow-y-auto',
            )}
            // A region that scrolls is reached by keyboard.
            tabIndex={row.label === 'mission' ? 0 : undefined}
          >
            {row.from !== undefined && (
              <>
                <span className="text-muted-foreground">{shown(row.label, row.from)}</span>{' '}
                <span aria-hidden="true">→</span>
                <span className="sr-only">{t.becomes}</span>{' '}
              </>
            )}
            {shown(row.label, row.value)}
          </dd>
        </React.Fragment>
      ))}
      {projects !== null && (
        <>
          <dt className="text-muted-foreground">
            {left > 0 ? t.actionProjectsLeft : t.actionProjects}
          </dt>
          <dd className="m-0 min-w-0 break-words text-foreground">{projects}</dd>
        </>
      )}
      {impact.length > 0 && (
        <>
          <dt className="text-muted-foreground">{impactLabel}</dt>
          <dd className="m-0 min-w-0 text-foreground">
            {impact.map(({ kind, count }) => t.actionImpact[kind](count)).join(', ')}
          </dd>
        </>
      )}
    </dl>
  )
  // The scroll area's viewport is reached by keyboard.
  return scrolls ? (
    <ScrollArea className="[&>[data-slot=scroll-area-viewport]]:max-h-80">{list}</ScrollArea>
  ) : (
    list
  )
}

/** The size and cost of the run a convention test card starts, with the cap it stops at. */
function RunSummary({ run }: { run: ConventionRun }) {
  const t = useT()
  const format = useEvalFormat()
  return (
    <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
      <dt className="text-muted-foreground">{t.evals.trials}</dt>
      <dd className="m-0">{format.integer(run.trials)}</dd>
      <dt className="text-muted-foreground">{t.evals.estimate}</dt>
      <dd className="m-0">
        {run.estimate
          ? t.evals.estimateRange(format.usd(run.estimate.lowUsd), format.usd(run.estimate.highUsd))
          : t.evals.estimateNone}
      </dd>
      <dt className="text-muted-foreground">{t.evals.cap}</dt>
      <dd className="m-0">
        {run.estimate
          ? t.evals.capUsd(format.usd(run.capUsd))
          : t.evals.capTokens(format.integer(run.maxTokens))}
      </dd>
    </dl>
  )
}

/**
 * Everything a convention test plan runs: the run's size and cost, then each new task in full
 * (what the agent is asked, its rule, its files) and each kept task. Nothing is cut: the tasks
 * decide what the owner's key pays for.
 */
function ConventionPlanDetails({ plan }: { plan: ConventionPlan }) {
  const t = useT()
  const packs = useRulePacks().data ?? []
  const { run } = plan
  const text = 'm-0 text-[13px]'
  return (
    <div className="flex flex-col gap-3 text-[13px]">
      {run ? (
        <RunSummary run={run} />
      ) : (
        <p className={cn(text, 'text-muted-foreground')}>{t.assistant.conventionPlan.noRun}</p>
      )}
      {plan.tasks.length > 0 && (
        <h4 className="m-0 text-[13px] font-semibold">{t.assistant.conventionPlan.newTasks}</h4>
      )}
      {plan.tasks.map((task) => (
        <section
          key={task.id}
          aria-label={task.id}
          className="flex flex-col gap-2 rounded-md border border-border p-3"
        >
          <span className="font-mono text-[12.5px]">{task.id}</span>
          <p className={text}>
            <span className="text-muted-foreground">{t.assistant.conventionPlan.rule}: </span>
            <RuleLabel rule={task.rule} packs={packs} />
          </p>
          <p className={cn(text, 'break-words whitespace-pre-wrap')}>
            <span className="text-muted-foreground">
              {t.assistant.conventionPlan.instruction}:{' '}
            </span>
            {task.instruction}
          </p>
          <TaskSentences followed={task.followed} broken={task.broken} />
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="self-start">
                {t.assistant.conventionPlan.files(task.files.length)}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-2 pt-2">
              {task.files.map((file) => (
                <CodeViewer
                  key={file.path}
                  title={file.path}
                  code={file.content}
                  wrap
                  maxHeight="12rem"
                />
              ))}
            </CollapsibleContent>
          </Collapsible>
        </section>
      ))}
      {plan.kept.length > 0 && (
        <h4 className="m-0 text-[13px] font-semibold">{t.assistant.conventionPlan.keptTasks}</h4>
      )}
      {plan.kept.map((task) => (
        <section
          key={task.id}
          aria-label={task.slug}
          className="flex flex-col gap-2 rounded-md border border-border p-3"
        >
          <span className="font-mono text-[12.5px]">{task.slug}</span>
          <p className={text}>
            <span className="text-muted-foreground">{t.assistant.conventionPlan.rule}: </span>
            <RuleLabel rule={task.rule} packs={packs} />
          </p>
          <p className={cn(text, 'break-words whitespace-pre-wrap')}>
            <span className="text-muted-foreground">
              {t.assistant.conventionPlan.instruction}:{' '}
            </span>
            {task.instruction}
          </p>
          <TaskSentences followed={task.followed} broken={task.broken} />
        </section>
      ))}
    </div>
  )
}

/** A convention test plan's card, read; null for any other action. */
const planOf = (action: AssistantAction): ConventionPlan | null =>
  action.name === 'plan_convention_test'
    ? conventionPlan(action.input, action.before ?? null)
    : null

/** The plan in full, or why it cannot be shown (then the card offers no accept). */
function ConventionPlanBlock({ plan }: { plan: ConventionPlan | null }) {
  const t = useT().assistant
  if (!plan) return null
  if (plan.readable) return <ConventionPlanDetails plan={plan} />
  return (
    <Alert variant="warning">
      <AlertDescription>{t.conventionPlan.unreadable}</AlertDescription>
    </Alert>
  )
}

/** What a convention test rerun would run and cost; nothing for any other action. */
function RerunBlock({ action }: { action: AssistantAction }) {
  if (action.name !== 'rerun_convention_test') return null
  const run = conventionRun(action.input, action.before ?? null)
  return run && <RunSummary run={run} />
}

/** The tab of the project an accepted action's link opens, when it is not the first one. */
function resultTab(name: string): 'agents' | 'code' | 'design' | null {
  if (name === 'set_project_agent_config') return 'agents'
  const domain = actionDomain(name)
  return domain === 'code' || domain === 'design' ? domain : null
}

/** Actions that create something and push the oldest out: nothing is deleted "with" them. */
const DROPS = new Set(['generate_files', 'import_code_map_from_github', 'plan_convention_test'])

export function AssistantActionCard({
  conversationId,
  messageId,
  action,
}: {
  conversationId: number
  messageId: number
  action: AssistantAction
}) {
  const t = useT().assistant
  const answer = useActionAnswer(conversationId)
  const card = React.useRef<HTMLDivElement>(null)
  // The server refused to apply a card that no longer said what it would do, and refreshed it.
  const changed = wasChanged(answer.error)
  const known = Object.hasOwn(t.actions, action.name)
  // A plan whose tasks do not read cannot be shown, so it cannot be accepted.
  const plan = planOf(action)
  // The buttons leave with the answer: the focus goes to the link it brought, else to the card.
  const answered = React.useRef(false)
  React.useEffect(() => {
    if (!answered.current || action.status === 'pending') return
    answered.current = false
    ;(card.current?.querySelector('a') ?? card.current)?.focus()
  }, [action.status])

  return (
    <ProposalCard
      ref={card}
      label={
        <>
          <Badge variant="outline">
            {known ? t.actions[action.name as keyof typeof t.actions] : t.actionUnknown}
          </Badge>
          {action.destructive && <Badge variant="destructive">{t.destructive}</Badge>}
        </>
      }
      title={known ? undefined : <code>{action.name}</code>}
      status={action.status}
    >
      <ActionDetails action={action} />
      <ConventionPlanBlock plan={plan} />
      <RerunBlock action={action} />
      {action.status === 'failed' && action.failure !== null && (
        <p className="m-0 text-[13px] text-destructive">
          {t.actionFailures[action.failure]}
          {/* Why the server refused it, known only from the answer itself. */}
          {action.failure === 'invalid' &&
            answer.isError &&
            ` ${getErrorMessage(answer.error, '')}`}
        </p>
      )}
      {action.status === 'pending' && changed && (
        <p role="status" className="m-0 text-[13px] text-destructive">
          {t.actionChanged}
        </p>
      )}
      {/* A deletion's result is null: its target is gone, so there is nothing to open. */}
      {action.status === 'accepted' && action.result && (
        <ResultLink result={action.result} tab={resultTab(action.name)} input={action.input} />
      )}
      {action.status === 'pending' && (
        <AnswerButtons
          busy={answer.isPending}
          destructive={action.destructive}
          canAccept={plan?.readable ?? true}
          onAnswer={(choice) => {
            answered.current = true
            answer.mutate(
              { messageId, index: action.index, answer: choice },
              {
                onError: (error) => {
                  // A refusal that carries the action shows on the card; any other is told here.
                  const told =
                    error instanceof TuyauError &&
                    (error.response as { action?: unknown } | undefined)?.action !== undefined
                  if (!told) toast.error(t.actionFailed)
                },
              },
            )
          }}
        />
      )}
    </ProposalCard>
  )
}
