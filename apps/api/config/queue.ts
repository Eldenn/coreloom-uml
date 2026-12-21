import { RedisCheck, RedisMemoryUsageCheck } from '@adonisjs/redis'
import { defineConfig } from '@nemoventures/adonis-jobs'
import { AI_QUEUE } from '#app/ai-runs/constants/ai-runs'
import { CODE_MAPS_QUEUE } from '#app/code-maps/constants/code-map'
import { CONVENTION_EVALS_QUEUE } from '#app/convention-evals/constants/queue'
import { SKILL_SCANS_QUEUE } from '#app/skills/constants/skill-scan'
import { SKILL_TOPICS_QUEUE } from '#app/skills/constants/skill-topics'
import { WEBHOOKS_QUEUE } from '#app/webhooks/constants/webhooks'

const queueConfig = defineConfig({
  /**
   * The default connection to use. The connection
   * should be defined in the "config/redis.ts" file.
   */
  connection: { connectionName: 'main' },

  /**
   * When enabled, all queues will use the same Redis connection instance.
   * This is the recommended setting for most applications.
   */
  useSharedConnection: true,

  /**
   * Health check configuration for your workers.
   */
  healthCheck: {
    enabled: true,
    endpoint: '/internal/healthz',
    checks: ({ connection }) => [
      new RedisCheck(connection),
      new RedisMemoryUsageCheck(connection).warnWhenExceeds('100MB').failWhenExceeds('200MB'),
    ],
  },

  /**
   * Workers metrics configuration. @julr/adonisjs-prometheus needs to be installed
   * to use this feature.
   */
  // metrics: {
  //   enabled: false,
  //   endpoint: '/internal/metrics',
  // },

  /**
   * OpenTelemetry configuration
   */
  // otel: {
  //   /**
  //    * Additional default attributes for the span created within each job.
  //    * Internally, we already add an attribute 'bullmq.job.name' with the job name.
  //    */
  //   defaultJobAttributes: (jobInstance) => ({
  //     ['apm.root_name']: jobInstance.job.name,
  //   }),
  // },

  /**
   * The name of the queue to use when no queue is explicitly specified
   * during job dispatching.
   */
  defaultQueue: 'default',

  /**
   * Configure your queues here. Each queue can have its own connection,
   * worker options, and job options
   */
  queues: {
    /**
     * The default queue for processing jobs
     */
    default: {},

    /**
     * GitHub code map extractions (`ImportGithubCodeMapJob`): one at a time across workers.
     * Each runs in a sandbox of its own, so this may be raised when imports queue up.
     */
    [CODE_MAPS_QUEUE]: { globalConcurrency: 1 },

    /**
     * Scans of the skills' copies with SkillSpector (`ScanSkillVersionJob`): listened to by the
     * `skill-scanner` worker only (`queue:work --queues=skill-scans`), the one image holding the
     * binary. Every other worker names its queues without this one (`queue:work` script, the
     * `queue-worker` services). One scan at a time.
     */
    [SKILL_SCANS_QUEUE]: { globalConcurrency: 1 },

    /**
     * The skill tagger (`ClassifySkillTopicsJob`): listened to by the `skill-tagger` worker only
     * (`queue:work --queues=skill-topics`), the one image that can load the embedding model. One
     * run at a time.
     */
    [SKILL_TOPICS_QUEUE]: { globalConcurrency: 1 },

    /**
     * The convention tests (`RunConventionEvalJob`, which starts `harbor run -e e2b` as one child
     * process on path I): listened to by the `convention-evals` worker only
     * (`queue:work --queues=convention-evals`), the one image holding Harbor. Every other worker
     * names its queues without this one. Each test holds an account lock of its own and runs its
     * trials in E2B sandboxes, so a run's limit is the install's, not this machine's: two runs at
     * a time, each with at most three trials at once.
     */
    [CONVENTION_EVALS_QUEUE]: { globalConcurrency: 2 },

    /**
     * Outbound webhooks (`DeliverWebhookJob`): listened to by the default `queue-worker`, the one
     * that has `WEBHOOK_SECRETS_ENCRYPTION_KEYS` to sign; never by the skill-scanner,
     * skill-tagger or convention-evals workers. Kept apart from `default` so that a slow
     * endpoint (10 s a call) never delays a mail or a prune.
     */
    [WEBHOOKS_QUEUE]: { globalConcurrency: 5 },

    /**
     * The owner's-model runs of the Code and Design tabs (one job class per `AiRunKind`, tracked
     * in `ai_runs`): listened to by the default `queue-worker`, which has the API's LLM settings,
     * the `claude` binary and a tmpfs `CLAUDE_CODE_HOME`. Each run holds a review sandbox of its
     * project, so a few at a time across the instance.
     */
    [AI_QUEUE]: { globalConcurrency: 3 },

    /**
     * Example of a queue with specific connection and options
     */
    // priority: {
    //   connection: { connectionName: 'priority' },
    //   globalConcurrency: 5,
    // },
  },
})

export default queueConfig

declare module '@nemoventures/adonis-jobs/types' {
  interface Queues extends InferQueues<typeof queueConfig> {}
}
