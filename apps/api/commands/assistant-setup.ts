import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class AssistantSetup extends BaseCommand {
  static commandName = 'assistant:setup'
  static description =
    'Schedule the prunes (idle assistant sandboxes, convention test sandboxes, requirement review sandboxes, old webhook deliveries) and build the sandbox templates'

  static options: CommandOptions = {
    startApp: true,
  }

  async run() {
    const { SANDBOX_PRUNE_SCHEDULE } = await import('#app/assistant/constants/repository')
    const { JobScheduler } = await import('@nemoventures/adonis-jobs')
    const { default: PruneAssistantSandboxesJob } = await import(
      '#app/jobs/prune-assistant-sandboxes_job'
    )
    await JobScheduler.schedule({
      key: SANDBOX_PRUNE_SCHEDULE.key,
      repeat: { pattern: SANDBOX_PRUNE_SCHEDULE.pattern, tz: 'UTC' },
      job: PruneAssistantSandboxesJob,
      data: {},
    })
    this.logger.success(`sandbox prune scheduled (${SANDBOX_PRUNE_SCHEDULE.pattern} UTC)`)

    // The sweep of the convention tests' sandboxes: every ten minutes, driven by E2B's list.
    const { EVAL_SWEEP_SCHEDULE } = await import('#app/convention-evals/constants/convention-evals')
    const { default: PruneConventionEvalSandboxesJob } = await import(
      '#app/jobs/prune-convention-eval-sandboxes_job'
    )
    await JobScheduler.schedule({
      key: EVAL_SWEEP_SCHEDULE.key,
      repeat: { pattern: EVAL_SWEEP_SCHEDULE.pattern, tz: 'UTC' },
      job: PruneConventionEvalSandboxesJob,
      data: {},
    })
    this.logger.success(`convention test sweep scheduled (${EVAL_SWEEP_SCHEDULE.pattern} UTC)`)

    // The sandboxes of idle or ended requirement review sessions: every ten minutes.
    const { REQUIREMENT_REVIEW_PRUNE_SCHEDULE } = await import(
      '#app/requirement-verdicts/constants/requirement-reviews'
    )
    const { default: PruneRequirementReviewSandboxesJob } = await import(
      '#app/jobs/prune-requirement-review-sandboxes_job'
    )
    await JobScheduler.schedule({
      key: REQUIREMENT_REVIEW_PRUNE_SCHEDULE.key,
      repeat: { pattern: REQUIREMENT_REVIEW_PRUNE_SCHEDULE.pattern, tz: 'UTC' },
      job: PruneRequirementReviewSandboxesJob,
      data: {},
    })
    this.logger.success(
      `requirement review sandboxes prune scheduled (${REQUIREMENT_REVIEW_PRUNE_SCHEDULE.pattern} UTC)`,
    )

    // The delivery log of the outbound webhooks: what is past its retention, daily.
    const { WEBHOOK_PRUNE_SCHEDULE } = await import('#app/webhooks/constants/webhooks')
    const { default: PruneWebhookDeliveriesJob } = await import(
      '#app/jobs/prune-webhook-deliveries_job'
    )
    await JobScheduler.schedule({
      key: WEBHOOK_PRUNE_SCHEDULE.key,
      repeat: { pattern: WEBHOOK_PRUNE_SCHEDULE.pattern, tz: 'UTC' },
      job: PruneWebhookDeliveriesJob,
      data: {},
    })
    this.logger.success(
      `webhook deliveries prune scheduled (${WEBHOOK_PRUNE_SCHEDULE.pattern} UTC)`,
    )

    // The template repository sandboxes start from (git, graphify, Node and our extractor's
    // bundle): built once per install and per bundle. A failure is logged, never fatal: the API
    // must start while E2B is down, and code maps from GitHub and the assistant's repository
    // tools answer "unavailable" until it is built.
    const { codeExtractBundle } = await import('#app/assistant/services/code-extract-bundle')
    const { default: RepositorySandbox } = await import(
      '#app/assistant/services/repository-sandbox'
    )
    const repositoryTemplate = codeExtractBundle()?.templateName ?? 'coreloom-uml-repository'
    try {
      const state = await (await this.app.container.make(RepositorySandbox)).ensureTemplate()
      if (state) this.logger.success(`sandbox template ${repositoryTemplate} ${state}`)
      else this.logger.warning('E2B_API_KEY is not set: no sandbox template, no GitHub import')
    } catch (error) {
      this.logger.error(`sandbox template ${repositoryTemplate} could not be built`)
      this.logger.error((error as Error).message)
    }

    // The template the convention tests' harness starts from (Node, pnpm, git), built the same way.
    const { EVAL_TEMPLATE_NAME } = await import('#app/convention-evals/constants/eval-sandbox')
    const { default: EvalSandboxes } = await import('#app/convention-evals/services/eval-sandbox')
    try {
      const state = await (await this.app.container.make(EvalSandboxes)).ensureTemplate()
      if (state) this.logger.success(`sandbox template ${EVAL_TEMPLATE_NAME} ${state}`)
    } catch {
      this.logger.error(`sandbox template ${EVAL_TEMPLATE_NAME} could not be built`)
    }
  }
}
