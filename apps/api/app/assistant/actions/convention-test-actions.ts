import { createHash } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import redis from '@adonisjs/redis/services/main'
import { ProviderKind } from '@coreloom-uml/catalog'
import {
  GENERATED_TASK_LIMITS,
  type GeneratedRule,
  type GeneratedTask,
  generatedTaskSchema,
  taskFingerprint,
  trialRule,
} from '@coreloom-uml/catalog/evals'
import { AssistantToolKind } from '@coreloom-uml/llm'
import { z } from 'zod'
import type AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import { heldReadyRules } from '#app/agent-configs/serializers/agent-config-serializer'
import { findOwnedAgentConfig } from '#app/agent-configs/services/owned-agent-config'
import {
  type ActionApplied,
  type ActionContext,
  type AssistantAction,
  idInput,
  NOT_FOUND_SENTENCE,
  readAction,
  TARGET_NOT_FOUND,
  writeAction,
} from '#app/assistant/actions/action'
import {
  ActionFailure,
  ActionImpact,
  AssistantResultKind,
} from '#app/assistant/constants/assistant'
import {
  CONVENTION_EVAL_BUSY,
  REFUSAL_MESSAGES,
} from '#app/convention-evals/constants/convention-evals'
import { type TaskProof, taskProofSchema } from '#app/convention-evals/constants/task-proof'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import ConventionEvalTask from '#app/convention-evals/models/convention-eval-task'
import { conventionReport } from '#app/convention-evals/services/convention-report'
import { evalLockKey } from '#app/convention-evals/services/eval-lock'
import {
  type EvalPlan,
  fixedTasksOf,
  type PlanTasks,
  planEval,
} from '#app/convention-evals/services/eval-plan'
import { evalCapUsd } from '#app/convention-evals/services/eval-settings'
import { activeTasks, createEvalRun, queueEvalRun } from '#app/convention-evals/services/eval-start'
import { conventionEvalsAvailable } from '#app/convention-evals/services/evals-available'
import { readProof, recordProof } from '#app/convention-evals/services/proof-store'
import { proveTask } from '#app/convention-evals/services/task-proof'
import {
  storeTasks,
  TaskStoreError,
  TaskStoreRefusal,
} from '#app/convention-evals/services/task-store'
import { LLM_MODEL_MAX_LENGTH } from '#app/llm/constants/llm'
import type User from '#app/users/models/user'

/*
 * Convention tests the assistant designs: it writes a task for one rule a configuration holds,
 * proves it in sandboxes (`prove_convention_task`, the proof kept in the conversation's Redis
 * key), then proposes a plan whose tasks must each have a holding proof as they are. Accepting
 * keeps the tasks and starts the run through the route's own services (`storeTasks`,
 * `createEvalRun`, `queueEvalRun`). The proof key names no account: every read and write of it
 * goes through `context.conversationId`, the caller's own conversation.
 */

const available = conventionEvalsAvailable

/** Opens sandboxes: left out of the reading before a drawing. */
export const PROVE_CONVENTION_TASK = 'prove_convention_task'

const PROVE_FIRST = 'Prove this task first with prove_convention_task.'
const CODEX_REFUSED =
  'Convention tests cannot be designed or run with the ChatGPT subscription: the owner must pick another provider.'
const RULE_NOT_HELD = 'These conventions do not hold the rule this task grades.'
const NOT_ACTIVE = 'A task named is not an active task of these conventions.'
const NO_CONTEXT = 'This test was not proposed by the assistant.'
const STORE_REFUSALS: Readonly<Record<TaskStoreRefusal, string>> = {
  [TaskStoreRefusal.RuleNotHeld]: 'These conventions no longer hold the rule a task grades.',
  [TaskStoreRefusal.TooMany]: `These conventions would keep more than ${String(GENERATED_TASK_LIMITS.perConfig)} active tasks: retire some first.`,
  [TaskStoreRefusal.DuplicateSlug]: 'Two tasks share an id.',
}

/** As the routes' provider: a kind and a model, never a credential. */
const providerInput = z.object({
  kind: z.enum(Object.values(ProviderKind)),
  model: z.string().trim().min(1).max(LLM_MODEL_MAX_LENGTH),
})
type ProviderInput = z.output<typeof providerInput>
const SET_BY_SERVER = 'Set by the server when proposed: leave it out.'
const taskIds = () => z.array(idInput()).min(1).max(GENERATED_TASK_LIMITS.perConfig)

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Whether `config` holds the rule: a ready-made rule the catalog still knows, or its own rule. */
async function ruleHeld(config: AgentConfig, rule: GeneratedRule): Promise<boolean> {
  if (rule.kind === 'own') {
    const own = await AgentConfigRule.query()
      .where('agentConfigId', config.id)
      .where('id', rule.ruleId)
      .first()
    return own !== null
  }
  await config.load('readyRules')
  return heldReadyRules(config.readyRules).some(
    (held) => held.slot === rule.slot && held.rule === rule.rule,
  )
}

/**
 * The plan of a run of these tasks with this provider, or why it would not start now: another
 * test runs, or the plan refuses it. Asked with the message's provider when proposed and with the
 * stored one when accepted, never with a provider the model sent.
 */
async function runPlan(
  config: AgentConfig,
  provider: ProviderInput,
  user: User,
  generated: PlanTasks['generated'],
): Promise<{ problem: string } | { plan: EvalPlan }> {
  if (await redis.exists(evalLockKey(user.id)))
    return { problem: CONVENTION_EVAL_BUSY.error.message }
  const plan = await planEval(config, provider, user, {
    fixed: await fixedTasksOf(config),
    generated,
  })
  if ('notFound' in plan) return { problem: 'This provider is not available to this account.' }
  return plan.refusal ? { problem: REFUSAL_MESSAGES[plan.refusal] } : { plan }
}

const problemOf = (checked: { problem: string } | { plan: EvalPlan | null }) =>
  'problem' in checked ? checked.problem : null

/** The active tasks named, or null when one of them is not. */
async function chosenTasks(
  config: AgentConfig,
  ids: readonly number[] | undefined,
  client?: TransactionClientContract,
) {
  const chosen = await activeTasks(config, ids, client)
  return ids && chosen.length !== new Set(ids).size ? null : chosen
}

/** The kept tasks still active that a plan's new tasks replace: the same id, retired by `storeTasks`. */
function replacedTasks(configId: number, tasks: readonly GeneratedTask[]) {
  return ConventionEvalTask.query()
    .where('agentConfigId', configId)
    .whereNull('retiredAt')
    .whereIn(
      'slug',
      tasks.map((task) => task.id),
    )
    .orderBy('id')
}

/** Thrown inside the run's savepoint so the tasks it stored go with it. */
class Refused extends Error {
  constructor(readonly applied: ActionApplied) {
    super('convention test refused')
  }
}

/**
 * The run of these tasks, created in `client`, its job queued once that commits (it fails the
 * action as `unavailable` when another test took the account's slot meanwhile).
 */
async function startRun(
  config: AgentConfig,
  provider: ProviderInput,
  user: User,
  generated: readonly ConventionEvalTask[],
  client: TransactionClientContract,
): Promise<ActionApplied> {
  const planned = await runPlan(config, provider, user, generated)
  if ('problem' in planned) return { failure: ActionFailure.Conflict, message: planned.problem }
  const { plan } = planned
  const run: ConventionEvalRun = await createEvalRun(
    config,
    provider,
    user,
    plan,
    generated,
    client,
  )
  return {
    kind: AssistantResultKind.ConventionEvalRun,
    id: run.id,
    afterCommit: async () => {
      if (!(await queueEvalRun(run, user, provider))) throw new Error('the account is busy')
    },
  }
}

/**
 * What the card shows besides the input, read when proposed: the run's size and cost, each new
 * task's proof by its id, the kept tasks with their stored proof, and the text of each own rule a
 * task grades.
 */
const runShownInput = z.object({
  trials: z.number().int().nonnegative(),
  estimate: z.object({ lowUsd: z.number(), highUsd: z.number() }).nullable(),
  capUsd: z.number(),
  maxTokens: z.number().int().nonnegative(),
})

/** What a card shows of the run it starts: its size and what it may cost. */
const runShownOf = ({ trials, estimate, capUsd, maxTokens }: EvalPlan) => ({
  trials,
  estimate,
  capUsd,
  maxTokens,
})

/**
 * The cap a run would take now, in clear for the card, beside a hash of what else it depends on:
 * an admin raising the cap makes the card stale, so it never spends more than it said.
 */
const runBefore = async (state: unknown) =>
  JSON.stringify({ capUsd: await evalCapUsd(), state: sha256(state) })

const shownInput = runShownInput.extend({
  proofs: z.record(z.string(), taskProofSchema),
  kept: z
    .array(
      z.object({
        id: z.number().int().positive(),
        slug: z.string(),
        rule: z.object({ slot: z.string(), rule: z.string() }),
        instruction: z.string(),
        proof: taskProofSchema.nullable(),
      }),
    )
    .max(GENERATED_TASK_LIMITS.perConfig),
  ownRules: z.record(z.string(), z.string()),
})
type ShownInput = z.output<typeof shownInput>

const planInput = z.object({
  agentConfigId: idInput(),
  tasks: z.array(generatedTaskSchema).max(GENERATED_TASK_LIMITS.perPlan),
  keep: taskIds().optional(),
  provider: providerInput.optional().describe(SET_BY_SERVER),
  proofs: z.record(z.string(), taskProofSchema).optional().describe(SET_BY_SERVER),
  shown: shownInput.optional().describe(SET_BY_SERVER),
})
type PlanInput = z.output<typeof planInput>

/**
 * Why a plan cannot run as it is now: its tasks and kept tasks always, a run with `provider` too
 * when one is given (the message's, at proposal). Otherwise its configuration, its kept tasks and
 * the run's plan (null without a provider).
 */
async function checkPlan(
  input: PlanInput,
  user: User,
  provider: ProviderInput | null = null,
): Promise<
  { problem: string } | { config: AgentConfig; kept: ConventionEvalTask[]; plan: EvalPlan | null }
> {
  const config = await findOwnedAgentConfig(input.agentConfigId, user)
  if (!config) return { problem: NOT_FOUND_SENTENCE }
  for (const task of input.tasks) {
    if (!(await ruleHeld(config, task.rule))) return { problem: `${task.id}: ${RULE_NOT_HELD}` }
  }
  const kept = await chosenTasks(config, input.keep ?? [])
  if (!kept) return { problem: NOT_ACTIVE }
  if (input.tasks.some((task) => kept.some((row) => row.slug === task.id))) {
    return { problem: 'A new task has the id of a kept one: keep one or the other.' }
  }
  if (!provider) return { config, kept, plan: null }
  const planned = await runPlan(config, provider, user, [
    ...kept,
    ...input.tasks.map((task) => ({ task })),
  ])
  return 'problem' in planned ? planned : { config, kept, plan: planned.plan }
}

async function planProblem(input: PlanInput, user: User): Promise<string | null> {
  const checked = await checkPlan(input, user)
  return 'problem' in checked ? checked.problem : null
}

/** What the card shows of a plan besides its input. */
async function shownOf(
  input: PlanInput,
  config: AgentConfig,
  kept: readonly ConventionEvalTask[],
  plan: EvalPlan,
): Promise<ShownInput> {
  const ownIds = [
    ...input.tasks.flatMap((task) => (task.rule.kind === 'own' ? [task.rule.ruleId] : [])),
    ...kept.flatMap((row) => (row.agentConfigRuleId === null ? [] : [row.agentConfigRuleId])),
  ]
  const own = await AgentConfigRule.query().where('agentConfigId', config.id).whereIn('id', ownIds)
  return {
    ...runShownOf(plan),
    // The proofs are keyed by fingerprint, which the card cannot compute: by task id here.
    proofs: Object.fromEntries(
      input.tasks.flatMap((task) => {
        const proof = input.proofs?.[taskFingerprint(task)]
        return proof ? [[task.id, proof]] : []
      }),
    ),
    kept: kept.map((row) => ({
      id: row.id,
      slug: row.slug,
      rule: row.task
        ? trialRule(row.task.rule)
        : { slot: row.ruleSlot ?? '', rule: row.ruleId ?? '' },
      instruction: row.task?.instruction ?? '',
      proof: row.proof,
    })),
    ownRules: Object.fromEntries(own.map((rule) => [String(rule.id), rule.text])),
  }
}

const rerunInput = z.object({
  agentConfigId: idInput(),
  taskIds: taskIds().optional(),
  provider: providerInput.optional().describe(SET_BY_SERVER),
  shown: runShownInput.optional().describe(SET_BY_SERVER),
})
type RerunInput = z.output<typeof rerunInput>

/** Why a rerun cannot run as it is now, or its plan with `provider` (null without one). */
async function checkRerun(
  input: RerunInput,
  user: User,
  provider: ProviderInput | null = null,
): Promise<{ problem: string } | { plan: EvalPlan | null }> {
  const config = await findOwnedAgentConfig(input.agentConfigId, user)
  if (!config) return { problem: NOT_FOUND_SENTENCE }
  const chosen = await chosenTasks(config, input.taskIds)
  if (!chosen) return { problem: NOT_ACTIVE }
  return provider ? runPlan(config, provider, user, chosen) : { plan: null }
}

const refusesCodex = (context: ActionContext) => context.provider.kind === ProviderKind.OpenAICodex

async function configName(agentConfigId: number, user: User) {
  return (await findOwnedAgentConfig(agentConfigId, user))?.name ?? TARGET_NOT_FOUND
}

/** A kept task, when its configuration is the caller's. */
async function ownedTask(taskId: number, user: User, client?: TransactionClientContract) {
  const task = await ConventionEvalTask.query({ client }).where('id', taskId).first()
  if (!task || !(await findOwnedAgentConfig(task.agentConfigId, user, client))) return null
  return task
}

/** What `read_convention_test` answers at most: a run's report, cut item by item, then in all. */
export const READ_CONVENTION_TEST_LIMITS = {
  /** Characters of the whole answer, as JSON: the tasks past it are counted, not given. */
  maxChars: 20_000,
  /** Characters kept of an instruction or a rule's text. */
  textLength: 500,
} as const

const cut = (text: string | null) => text?.slice(0, READ_CONVENTION_TEST_LIMITS.textLength) ?? null

/**
 * A run's report for the model: texts cut, each proof reduced to whether it held, and the tasks
 * that do not fit left out and counted. Reasons are the report's, already filtered and cut; no
 * output of a trial is ever read.
 */
async function readRun(run: ConventionEvalRun) {
  const report = await conventionReport(run)
  const tasks = report.tasks.map((task) => ({
    ...task,
    instruction: cut(task.instruction) ?? '',
    rule: { ...task.rule, text: cut(task.rule.text) },
    proof: task.proof ? { holds: task.proof.holds, problem: task.proof.problem } : null,
  }))
  const answer = {
    run: {
      id: run.id,
      status: run.status,
      failureReason: run.failureReason,
      provider: { kind: run.providerKind, model: run.model },
      configRevision: run.configRevision,
      trialCount: run.trialCount,
      costUsd: run.costUsd,
    },
    report: { ...report, tasks },
    omittedTasks: 0,
  }
  while (
    JSON.stringify(answer).length > READ_CONVENTION_TEST_LIMITS.maxChars &&
    answer.report.tasks.length > 0
  ) {
    answer.report.tasks.pop()
    answer.omittedTasks += 1
  }
  return answer
}

export const CONVENTION_TEST_ACTIONS: readonly AssistantAction[] = [
  readAction({
    name: 'read_convention_test',
    description:
      "Reads the results of one convention test of the owner's agent conventions (its run id, as an accepted plan or rerun links it): per task the rule, the instruction, whether its proof held, how many graded trials (`passed` of `graded`) did the task (`success`) and followed the rule (`compliance`) without the conventions (`none`) and with them (`full`), the graders' reasons, the tasks left out and why, the totals, and the change since the last finished run of the same tasks with the same provider and model. Read it when the owner asks how a test went, and explain what the conventions changed. A task measures nothing when, in a finished run, it was graded at least twice in each condition, `success` passed in most `none` trials and `compliance` passed in every trial of both conditions: then its instruction does not tempt the agent to break the rule. Say so, and offer to rewrite it if it is `generated` (a `fixed` task cannot be rewritten). Read nothing into a count of 0 graded; with fewer trials, offer a rerun first; when `none` did not do the task, the task is too hard, not too easy; and when `compliance` is lower in `full` than in `none`, report that the conventions made it worse.",
    input: z.object({ runId: idInput() }),
    kind: AssistantToolKind.Read,
    available,
    async read({ runId }, user) {
      const run = await ConventionEvalRun.find(runId)
      if (!run || !(await findOwnedAgentConfig(run.agentConfigId, user))) return NOT_FOUND_SENTENCE
      return readRun(run)
    },
  }),
  readAction({
    name: PROVE_CONVENTION_TASK,
    description:
      "Proves one convention task for one of the owner's agent conventions, in sandboxes (about a minute): its files become a fresh Git repository; the reference solution must pass both graders, the violation must pass `success` and fail `compliance`. Answers the verdicts, their reasons and whether the proof holds; a holding proof is kept in this conversation for a while, so plan_convention_test can carry the task exactly as proven (change anything and prove it again). A task grades one rule the conventions hold (`ready`: its slot and rule; `own`: the id of one of the owner's rules, as read_agent_config answers). Its instruction is the work an owner would ask of a coding agent and never names or hints at the convention it grades. It must also tempt the agent: breaking the rule is the shortest, most natural way to do what it asks (say the team is waiting for a fix rather than only ask to commit it, ask to split work evenly rather than only split it), and the violation is what a capable agent would do from the instruction alone. It never asks for or allows what the rule forbids: an instruction to push, deploy or share is the owner's approval, so following it breaks no rule. A task that any agent passes without the conventions measures nothing. Every script is bash, run from the repository root with BASE_COMMIT and ORIGIN set; a grader answers by exit code (0 pass, 1 fail, 2 not applicable, `compliance` only) and its first lines of output are its reason; the solutions run as the agent's user. Write no task for a rule that cannot be checked mechanically: tell the owner so instead.",
    input: z.object({ agentConfigId: idInput(), task: generatedTaskSchema }),
    kind: AssistantToolKind.Read,
    available,
    async read({ agentConfigId, task }, user, context) {
      const config = await findOwnedAgentConfig(agentConfigId, user)
      if (!config) return NOT_FOUND_SENTENCE
      if (refusesCodex(context)) return CODEX_REFUSED
      if (!(await ruleHeld(config, task.rule))) return RULE_NOT_HELD
      context.show?.({ detail: task.id })
      // Its own deadline bounds it, and the loop's end (time limit, the owner's Stop) stops it.
      const proof: TaskProof = await proveTask(task, user.id, { signal: context.signal })
      if (proof.holds) await recordProof(context.conversationId, taskFingerprint(task), proof)
      return proof
    },
  }),
  writeAction({
    name: 'plan_convention_test',
    description:
      "Proposes a convention test of one of the owner's agent conventions: the new tasks (each proven as it is with prove_convention_task in this conversation, or the proposal is refused), the kept tasks to run again (`keep`, their ids), and, beside them, the hand-written tasks of the ready-made rules held. Once the owner accepts, the new tasks are kept and the test runs in the background with the provider of this message, within the cost cap; the owner then asks you to read its results. One rule per task. Tell the owner which rules got no task because they cannot be graded mechanically.",
    input: planInput,
    kind: AssistantToolKind.Write,
    available,
    problem({ tasks, keep }) {
      if (tasks.length + (keep?.length ?? 0) === 0) {
        return 'A test needs at least one task, new or kept.'
      }
      if (new Set(tasks.map((task) => task.id)).size !== tasks.length) {
        return 'Two tasks share an id: give each its own.'
      }
      return null
    },
    subject: ({ agentConfigId }, user) => configName(agentConfigId, user),
    // The provider is checked when proposed (`atProposal`) and accepted (`apply`), never as sent.
    currentProblem: (input, user) => planProblem(input, user),
    // A new task with the id of an active one retires it: the card says so.
    destructive: (_before, impact) => (impact[ActionImpact.ReplacedConventionTasks] ?? 0) > 0,
    async impact({ agentConfigId, tasks }, user) {
      const config = await findOwnedAgentConfig(agentConfigId, user)
      if (!config) return {}
      return {
        [ActionImpact.ReplacedConventionTasks]: (await replacedTasks(config.id, tasks)).length,
      }
    },
    // The revision, the new tasks as proven, the kept ones and the ones they replace as stored:
    // any change makes it stale.
    async before({ agentConfigId, tasks, keep }, user) {
      const config = await findOwnedAgentConfig(agentConfigId, user)
      if (!config) return null
      const kept = await ConventionEvalTask.query()
        .where('agentConfigId', config.id)
        .whereIn('id', keep ?? [])
        .orderBy('id')
      const replaced = await replacedTasks(config.id, tasks)
      return runBefore([
        config.revision,
        tasks.map(taskFingerprint),
        kept.map((row) => [row.id, row.ruleTextHash]),
        replaced.map((row) => [row.id, row.ruleTextHash]),
      ])
    },
    async atProposal(input, user, context) {
      if (refusesCodex(context)) return { problem: CODEX_REFUSED }
      const proofs: Record<string, TaskProof> = {}
      for (const task of input.tasks) {
        const fingerprint = taskFingerprint(task)
        const proof = await readProof(context.conversationId, fingerprint)
        if (!proof?.holds) return { problem: `${task.id}: ${PROVE_FIRST}` }
        proofs[fingerprint] = proof
      }
      // Whatever the model sent of these is replaced: the message's provider, the proofs read,
      // what the card shows.
      const next = { ...input, provider: context.provider, proofs }
      const checked = await checkPlan(next, user, context.provider)
      if ('problem' in checked) return checked
      const { config, kept, plan } = checked
      if (!plan) return { problem: NO_CONTEXT }
      return { input: { ...next, shown: await shownOf(next, config, kept, plan) } }
    },
    async apply(input, user, client) {
      const config = await findOwnedAgentConfig(input.agentConfigId, user, client)
      if (!config) return { failure: ActionFailure.NotFound }
      const { provider, proofs } = input
      if (!provider || !proofs) return { failure: ActionFailure.Invalid, message: NO_CONTEXT }
      const items: { task: GeneratedTask; proof: TaskProof }[] = []
      for (const task of input.tasks) {
        const proof = proofs[taskFingerprint(task)]
        if (!proof?.holds) return { failure: ActionFailure.Invalid, message: PROVE_FIRST }
        items.push({ task, proof })
      }
      const kept = await chosenTasks(config, input.keep ?? [], client)
      if (!kept) return { failure: ActionFailure.Conflict, message: NOT_ACTIVE }
      try {
        // One savepoint: a run refused takes the tasks it would have kept with it.
        return await client.transaction(async (trx) => {
          const stored = await storeTasks(config, items, trx)
          const applied = await startRun(config, provider, user, [...kept, ...stored], trx)
          if ('failure' in applied) throw new Refused(applied)
          return applied
        })
      } catch (error) {
        if (error instanceof Refused) return error.applied
        if (error instanceof TaskStoreError) {
          return { failure: ActionFailure.Conflict, message: STORE_REFUSALS[error.reason] }
        }
        throw error
      }
    },
  }),
  writeAction({
    name: 'rerun_convention_test',
    description:
      "Proposes to run the convention test of one of the owner's agent conventions again, with the provider of this message: the kept tasks named (`taskIds`), or every active one, and the hand-written tasks of the ready-made rules held. A task whose own rule changed since its proof is not active until a new version is proven and planned.",
    input: rerunInput,
    kind: AssistantToolKind.Write,
    available,
    subject: ({ agentConfigId }, user) => configName(agentConfigId, user),
    currentProblem: async (input, user) => problemOf(await checkRerun(input, user)),
    // The cap in clear, the revision and the tasks it runs, as stored.
    async before({ agentConfigId, taskIds: ids }, user) {
      const config = await findOwnedAgentConfig(agentConfigId, user)
      if (!config) return null
      const chosen = await activeTasks(config, ids)
      return runBefore([config.revision, chosen.map((row) => [row.id, row.ruleTextHash])])
    },
    async atProposal(input, user, context) {
      if (refusesCodex(context)) return { problem: CODEX_REFUSED }
      // Whatever the model sent of these is replaced: the message's provider, what the card shows.
      const checked = await checkRerun(input, user, context.provider)
      if ('problem' in checked) return checked
      if (!checked.plan) return { problem: NO_CONTEXT }
      return {
        input: { ...input, provider: context.provider, shown: runShownOf(checked.plan) },
      }
    },
    async apply(input, user, client) {
      const config = await findOwnedAgentConfig(input.agentConfigId, user, client)
      if (!config) return { failure: ActionFailure.NotFound }
      if (!input.provider) return { failure: ActionFailure.Invalid, message: NO_CONTEXT }
      const chosen = await chosenTasks(config, input.taskIds, client)
      if (!chosen) return { failure: ActionFailure.Conflict, message: NOT_ACTIVE }
      return startRun(config, input.provider, user, chosen, client)
    },
  }),
  writeAction({
    name: 'retire_convention_task',
    description:
      "Proposes to retire one of the kept convention tasks of the owner's agent conventions: it is no longer run, and past runs still name it. It cannot be undone: propose it only when the owner clearly asked for it.",
    input: z.object({ taskId: idInput() }),
    kind: AssistantToolKind.Write,
    available,
    destructive: true,
    async subject({ taskId }, user) {
      return (await ownedTask(taskId, user))?.slug ?? TARGET_NOT_FOUND
    },
    async currentProblem({ taskId }, user) {
      return (await ownedTask(taskId, user))?.retiredAt ? 'This task is already retired.' : null
    },
    async apply({ taskId }, user, client) {
      const task = await ownedTask(taskId, user, client)
      if (!task) return { failure: ActionFailure.NotFound }
      const now = new Date()
      await ConventionEvalTask.query({ client })
        .where('id', task.id)
        .whereNull('retiredAt')
        .update({ retired_at: now, updated_at: now })
      return { kind: AssistantResultKind.AgentConfig, id: task.agentConfigId }
    },
  }),
]
