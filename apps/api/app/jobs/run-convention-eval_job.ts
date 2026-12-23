import {
  AGENTS_FILE,
  acceptedLines,
  findRuleGroup,
  RULE_PACKS,
  Target,
} from '@coreloom-uml/catalog'
import { clashes, type GeneratedRule, trialRule, workspaceFiles } from '@coreloom-uml/catalog/evals'
import { LlmCallError, type ProviderSettings } from '@coreloom-uml/llm'
import { Job } from '@nemoventures/adonis-jobs'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import { DateTime } from 'luxon'
import AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigRule from '#app/agent-configs/models/agent-config-rule'
import { heldReadyRules } from '#app/agent-configs/serializers/agent-config-serializer'
import { neutralContext, render, sharedInputs } from '#app/agent-configs/services/agent-context'
import type { AgentReadyRuleOutput } from '#app/agent-configs/validators/agent-configs-output'
import {
  CONVENTION_EVAL_LIMITS,
  CONVENTION_EVALS_QUEUE,
  EvalAgent,
  EvalFailureReason,
  EvalPath,
  EvalRunStatus,
  SERIAL_KINDS,
  type SkippedTask,
  SkippedTaskReason,
} from '#app/convention-evals/constants/convention-evals'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import { cliPathEnabled } from '#app/convention-evals/services/cli-path'
import { killRunSandboxes, runCli } from '#app/convention-evals/services/cli-run'
import { priceOf } from '#app/convention-evals/services/eval-cost'
import {
  createRunFolder,
  purgeRunFoldersOnce,
  removeRunFolder,
} from '#app/convention-evals/services/eval-folders'
import { releaseEvalLock, renewEvalLock } from '#app/convention-evals/services/eval-lock'
import { EVAL_CONDITIONS, routeOf, tasksFor } from '#app/convention-evals/services/eval-plan'
import { buildGraderArchive } from '#app/convention-evals/services/grader-bundle'
import {
  type HarnessTask,
  type HarnessTrial,
  runHarness,
} from '#app/convention-evals/services/harness-run'
import { SecretFilter } from '#app/convention-evals/services/output-filter'
import { RunLedger } from '#app/convention-evals/services/run-ledger'
import { taskStates } from '#app/convention-evals/services/task-store'
import { userLanguageModel } from '#app/llm/services/language-models'
import { resolveCredential } from '#app/llm-connections/services/llm-credential'
import { JobStopped, stoppable } from '#app/queue-jobs/services/job-stop'
import { assertOwner } from '#app/shared/authorization/assert-owner'
import User from '#app/users/models/user'

/**
 * Runs a convention test (the assistant's accepted plan or rerun). Its data holds ids and kinds
 * only: the credential is resolved here, in `process()`, through `resolveCredential`, and never
 * leaves this process but for Harbor's environment on path I. The configuration's files are
 * rendered now (`render`, the current catalog), the trials of the assistant's tasks it was started
 * with (those no longer active are skipped and kept on the run as `skipped_tasks`; path I runs the
 * hand-written tasks of the held rules instead) run on the path its provider's kind calls for, and
 * every text is filtered before it is stored. The run stops at the
 * cap (`cancelled`), at the hard limit (`cancelled`, `time_limit`) or on a leak (`leaked`). The
 * account lock and the run's folder are released in a `finally`, whatever happened. Logs carry
 * ids, counts and reasons only. Never retried: a test spends the owner's money.
 */
export type RunConventionEvalJobData = {
  runId: number
  provider: { kind: ProviderSettings['kind']; model: string }
}

export default class RunConventionEvalJob extends Job<RunConventionEvalJobData, void> {
  static defaultQueue = CONVENTION_EVALS_QUEUE

  static options: BullJobsOptions = {
    attempts: 1,
    removeOnComplete: 100,
    removeOnFail: 100,
  }

  /**
   * The signal that ends a run at its path's hard limit, counted from `process()`. A seam: the
   * specs give a shorter one rather than change `CONVENTION_EVAL_LIMITS`.
   */
  static deadlineOf: (path: EvalPath) => AbortSignal = (path) =>
    AbortSignal.timeout(CONVENTION_EVAL_LIMITS.hardLimitMs[path])

  async process(): Promise<void> {
    await stoppable(this.job, (signal) => this.runTest(signal))
  }

  /** Stopped before its work began: nothing else would end the run, nor give its slot back. */
  async onFailed(): Promise<void> {
    if (!(this.error instanceof JobStopped)) return
    const run = await ConventionEvalRun.find(this.data.runId)
    if (run?.status !== EvalRunStatus.Queued) return
    await this.end(run, EvalRunStatus.Cancelled, EvalFailureReason.Stopped)
    await releaseEvalLock(run.userId, String(run.id))
  }

  private async runTest(signal: AbortSignal): Promise<void> {
    const run = await ConventionEvalRun.find(this.data.runId)
    if (!run) return
    const holder = String(run.id)
    if (run.status !== EvalRunStatus.Queued) {
      this.logger.warn({ runId: run.id, status: run.status }, 'convention test not queued')
      // Ended meanwhile (the sweep, a failed dispatch): its slot is free again, if still its.
      if (run.status !== EvalRunStatus.Running) await releaseEvalLock(run.userId, holder)
      return
    }
    let dir: string | null = null
    try {
      // The slot from now for the whole hard limit: the run may have waited in the queue.
      if (!(await renewEvalLock(run.userId, run.path, holder))) {
        return await this.end(run, EvalRunStatus.Failed, EvalFailureReason.Busy)
      }
      const user = await User.find(run.userId)
      const config = await AgentConfig.find(run.agentConfigId)
      if (!user || !config || !assertOwner(config, user)) {
        return await this.end(run, EvalRunStatus.Failed, EvalFailureReason.RunnerFailed)
      }
      await purgeRunFoldersOnce()
      run.status = EvalRunStatus.Running
      run.startedAt = DateTime.now()
      await run.save()

      dir = await createRunFolder(run.id)
      const outcome = await this.runTrials(run, user, config, dir, signal)
      await this.end(run, outcome.status, outcome.reason)
    } catch (error) {
      const reason = error instanceof LlmCallError ? error.reason : EvalFailureReason.RunnerFailed
      // The class name only: a message may hold a path, a provider's text or worse.
      this.logger.error(
        { runId: run.id, error: error instanceof Error ? error.constructor.name : typeof error },
        'convention test failed',
      )
      await this.end(run, EvalRunStatus.Failed, reason).catch(() => undefined)
    } finally {
      if (dir) await removeRunFolder(dir).catch(() => undefined)
      if (run.path === EvalPath.Cli) await killRunSandboxes(run.id).catch(() => 0)
      await releaseEvalLock(run.userId, holder)
    }
    // The run ended as stopped: so does its job.
    if (run.failureReason === EvalFailureReason.Stopped) signal.throwIfAborted()
  }

  private async runTrials(
    run: ConventionEvalRun,
    user: User,
    config: AgentConfig,
    dir: string,
    signal: AbortSignal,
  ): Promise<{ status: EvalRunStatus; reason: string | null }> {
    const provider: ProviderSettings = this.data.provider
    const route = routeOf(provider.kind)
    await config.load('readyRules')
    const held = heldReadyRules(config.readyRules)
    // The hand-written tasks are path I's only: path II runs the assistant's tasks alone.
    const tasks = route.path === EvalPath.Cli ? tasksFor(held) : []

    // The shared rules are what is tested: the architecture of no project, whoever follows them.
    const inputs = { ...(await sharedInputs(config)), project: neutralContext(config) }
    const target = { [EvalAgent.ClaudeCode]: Target.ClaudeCode, [EvalAgent.Codex]: Target.Codex }
    const extra = route.agent === EvalAgent.Harness ? null : target[route.agent]
    const rendered = render({
      ...inputs,
      targets:
        extra && !inputs.targets.includes(extra) ? [...inputs.targets, extra] : inputs.targets,
    })
    const files = workspaceFiles(rendered.files)
    const { kept, skipped } = await generatedTasksOf(run, config, held, files, route.path)
    // The revision tested is the one rendered now, whatever it was when the run was asked for.
    run.configRevision = config.revision
    run.skippedTasks = skipped.length > 0 ? skipped : null
    // The trials it schedules now, the skipped tasks left out: the progress counts to these.
    run.trialCount =
      (tasks.length + kept.length) * EVAL_CONDITIONS.length * CONVENTION_EVAL_LIMITS.attempts
    await run.save()
    if (tasks.length + kept.length === 0) {
      return { status: EvalRunStatus.Failed, reason: EvalFailureReason.NothingToTest }
    }
    const deadline = AbortSignal.any([RunConventionEvalJob.deadlineOf(route.path), signal])
    const price = priceOf(provider.kind, provider.model)

    if (route.path === EvalPath.Cli && route.agent !== EvalAgent.Harness && route.providerHost) {
      // Checked again where Harbor would start: a run queued before the setting was turned off.
      if (!cliPathEnabled()) {
        return { status: EvalRunStatus.Failed, reason: EvalFailureReason.CliPathUnavailable }
      }
      const resolved = await resolveCredential(provider, user)
      const credential =
        'credential' in resolved && typeof resolved.credential === 'string'
          ? resolved.credential
          : ''
      if (!credential) {
        return { status: EvalRunStatus.Failed, reason: EvalFailureReason.CredentialUnavailable }
      }
      const graderArchive = await buildGraderArchive(dir)
      const ledger = new RunLedger(run, route.agent, price, new SecretFilter([credential]))
      await runCli({
        agent: route.agent,
        model: provider.model,
        providerHost: route.providerHost,
        credential,
        tasks,
        files,
        graderArchive,
        ledger,
        dir,
        deadline,
        accountId: user.id,
      })
      return this.outcome(ledger, EvalPath.Cli)
    }

    const built = await userLanguageModel(provider, user)
    if (!('model' in built)) {
      const reason = 'reason' in built ? built.reason : EvalFailureReason.CredentialUnavailable
      return { status: EvalRunStatus.Failed, reason }
    }
    // No credential enters a harness sandbox; the filter still looks for every secret's shape.
    const ledger = new RunLedger(run, route.agent, price, new SecretFilter([]))
    await runHarness({
      model: built.model,
      trials: harnessTrials(kept),
      files,
      agentsMd: files[AGENTS_FILE] ?? null,
      ledger,
      deadline,
      concurrency: SERIAL_KINDS.includes(provider.kind) ? 1 : CONVENTION_EVAL_LIMITS.concurrency,
      accountId: user.id,
    })
    return this.outcome(ledger, EvalPath.Harness)
  }

  private async outcome(ledger: RunLedger, path: EvalPath) {
    await ledger.save()
    if (ledger.stopped === EvalFailureReason.Leaked) {
      return { status: EvalRunStatus.Leaked, reason: EvalFailureReason.Leaked }
    }
    if (ledger.stopped) return { status: EvalRunStatus.Cancelled, reason: ledger.stopped }
    // No trial to judge (on the harness: no transcript; on a CLI: nothing graded) is no result:
    // the run failed, for the reason most of its trials gave.
    if ((path === EvalPath.Harness ? ledger.completed : ledger.graded) === 0) {
      return {
        status: EvalRunStatus.Failed,
        reason: ledger.commonError ?? EvalFailureReason.RunnerFailed,
      }
    }
    return { status: EvalRunStatus.Done, reason: null }
  }

  /**
   * Ends the run, unless it already ended (the sweep took it for a dead worker's): a run that
   * ended stays as it ended.
   */
  private async end(run: ConventionEvalRun, status: EvalRunStatus, reason: string | null) {
    const endedAt = DateTime.now()
    const updated = await ConventionEvalRun.query()
      .where('id', run.id)
      .whereIn('status', [EvalRunStatus.Queued, EvalRunStatus.Running])
      .update({ status, failureReason: reason, endedAt: endedAt.toSQL() })
    if (Number(updated[0] ?? 0) === 0) {
      this.logger.warn({ runId: run.id, status }, 'convention test already ended')
      return
    }
    run.status = status
    run.failureReason = reason
    run.endedAt = endedAt
    const trials = await run.related('trials').query().count('* as total')
    this.logger.info(
      {
        runId: run.id,
        agentConfigId: run.agentConfigId,
        path: run.path,
        kind: run.providerKind,
        status,
        reason,
        trials: Number(trials[0]?.$extras.total ?? 0),
      },
      'convention test ended',
    )
  }
}

/** The first of a task's files that would clash with a rendered convention file, or null. */
export function clashingPath(
  taskFiles: Readonly<Record<string, string>>,
  files: Readonly<Record<string, string>>,
): string | null {
  const rendered = Object.keys(files)
  return Object.keys(taskFiles).find((path) => rendered.some((file) => clashes(path, file))) ?? null
}

/**
 * The assistant's tasks the run was started with (`convention_eval_run_tasks`), as they stand
 * now: an active one runs; one waiting for a new version to be planned (`to_review`), whose rule
 * is gone, or retired since is
 * skipped, and so is one whose files would clash with the configuration's rendered files (before
 * any sandbox opens) or, on path I, any of them (its CLI runs the hand-written tasks only).
 */
async function generatedTasksOf(
  run: ConventionEvalRun,
  config: AgentConfig,
  held: readonly AgentReadyRuleOutput[],
  files: Readonly<Record<string, string>>,
  path: EvalPath,
): Promise<{ kept: HarnessTask[]; skipped: SkippedTask[] }> {
  const asked = await run.related('tasks').query().select('id')
  if (asked.length === 0) return { kept: [], skipped: [] }
  const ids = new Set(asked.map((row) => row.id))
  const own = await AgentConfigRule.query().where('agentConfigId', config.id)
  const ownTexts = new Map(own.map((rule) => [rule.id, rule.text]))
  const kept: HarnessTask[] = []
  const skipped: SkippedTask[] = []
  for (const { row, state } of await taskStates(config)) {
    if (!ids.has(row.id)) continue
    const skip = (reason: SkippedTaskReason) =>
      skipped.push({ taskId: row.id, slug: row.slug, reason })
    // A task that no longer reads already reads `to_review`; the check narrows its type.
    if (state !== 'active' || !row.task) {
      skip(state === 'active' ? SkippedTaskReason.ToReview : state)
    } else if (path === EvalPath.Cli) skip(SkippedTaskReason.CliPath)
    else if (clashingPath(row.task.files, files) !== null) skip(SkippedTaskReason.FilesClash)
    else {
      const ruleText = ruleTextOf(row.task.rule, held, ownTexts)
      kept.push({ task: row.task, rowId: row.id, ruleText })
    }
  }
  return { kept, skipped }
}

/**
 * The text of the rule a generated task is about, as the configuration holds it: the owner's own
 * rule, or the lines a ready-made rule writes in AGENTS.md (its id when it writes none).
 */
export function ruleTextOf(
  rule: GeneratedRule,
  held: readonly AgentReadyRuleOutput[],
  ownTexts: ReadonlyMap<number, string>,
): string {
  if (rule.kind === 'own') return ownTexts.get(rule.ruleId) ?? ''
  const group = findRuleGroup(RULE_PACKS, rule.slot)
  const lines = group
    ? acceptedLines(
        group,
        held.filter((item) => item.slot === rule.slot),
      ).filter((line) => line.rule === rule.rule)
    : []
  return lines.map((line) => line.text).join(' ') || rule.rule
}

/** Every trial of the run, by attempt then task then condition, so a cut run stays balanced. */
export function harnessTrials(tasks: readonly HarnessTask[]): HarnessTrial[] {
  const trials: HarnessTrial[] = []
  for (let attempt = 1; attempt <= CONVENTION_EVAL_LIMITS.attempts; attempt++) {
    for (const source of tasks) {
      for (const condition of EVAL_CONDITIONS) {
        const { task, rowId } = source
        trials.push({
          task: { id: task.id, rule: trialRule(task.rule), instruction: task.instruction },
          generatedTaskId: rowId,
          condition,
          attempt,
          source,
        })
      }
    }
  }
  return trials
}
