import { AiRunStatus } from '#app/ai-runs/constants/ai-runs'
import { finishRun } from '#app/ai-runs/services/ai-runs'
import { CodeMapStatus, GITHUB_IMPORT_FAILURES } from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import { EvalFailureReason, EvalRunStatus } from '#app/convention-evals/constants/convention-evals'
import ConventionEvalRun from '#app/convention-evals/models/convention-eval-run'
import { releaseEvalLock } from '#app/convention-evals/services/eval-lock'
import CaptureSkillVersionJob from '#app/jobs/capture-skill-version_job'
import ClassifySkillTopicsJob from '#app/jobs/classify-skill-topics_job'
import ComputeArchitectureDriftJob from '#app/jobs/compute-architecture-drift_job'
import DeliverWebhookJob, { type DeliverWebhookJobData } from '#app/jobs/deliver-webhook_job'
import FollowGithubPushJob from '#app/jobs/follow-github-push_job'
import ImportGithubCodeMapJob, {
  type ImportGithubCodeMapJobData,
} from '#app/jobs/import-github-code-map_job'
import JudgeRequirementsJob from '#app/jobs/judge-requirements_job'
import ProposeCodeRulesJob from '#app/jobs/propose-code-rules_job'
import PruneAssistantSandboxesJob from '#app/jobs/prune-assistant-sandboxes_job'
import PruneConventionEvalSandboxesJob from '#app/jobs/prune-convention-eval-sandboxes_job'
import PruneRequirementReviewSandboxesJob from '#app/jobs/prune-requirement-review-sandboxes_job'
import PruneWebhookDeliveriesJob from '#app/jobs/prune-webhook-deliveries_job'
import RefreshSkillsJob from '#app/jobs/refresh-skills_job'
import RefreshToolsJob from '#app/jobs/refresh-tools_job'
import RefreshWatchJob from '#app/jobs/refresh-watch_job'
import RunConventionEvalJob from '#app/jobs/run-convention-eval_job'
import ScanSkillVersionJob from '#app/jobs/scan-skill-version_job'
import SendMailJob from '#app/jobs/send-mail_job'
import {
  acquireSkillsRefresh,
  releaseSkillsRefresh,
} from '#app/skills/services/skills-refresh-lock'
import { acquireToolsRefresh, releaseToolsRefresh } from '#app/tools/services/tools-refresh-lock'
import { acquireWatchRefresh, releaseWatchRefresh } from '#app/watch/services/watch-refresh-lock'
import { WebhookDeliveryStatus, WebhookFailure } from '#app/webhooks/constants/webhooks'
import WebhookDelivery from '#app/webhooks/models/webhook-delivery'

/** What the admin may do with a job of one class, and what each action must settle. */
export type JobControl = {
  /** Its `process()` runs in `stoppable`. */
  stoppable?: true
  /** Running it again after a failure does something: its rows do not say it already ended. */
  retryable?: true
  /** The slot the job holds from its launch until it ends: taken for a retry, freed by a removal. */
  slot?: { acquire: () => Promise<boolean>; release: () => Promise<void> }
  /** Settles the rows of a job deleted before it ran, which would wait for it forever. */
  abandon?: (data: never) => Promise<void>
}

/** A class not listed here can only be deleted. */
const CONTROLS: Readonly<Record<string, JobControl>> = {
  [RefreshSkillsJob.jobName]: {
    stoppable: true,
    retryable: true,
    slot: { acquire: acquireSkillsRefresh, release: releaseSkillsRefresh },
  },
  [RefreshToolsJob.jobName]: {
    stoppable: true,
    retryable: true,
    slot: { acquire: acquireToolsRefresh, release: releaseToolsRefresh },
  },
  [RefreshWatchJob.jobName]: {
    stoppable: true,
    retryable: true,
    slot: { acquire: acquireWatchRefresh, release: releaseWatchRefresh },
  },
  [ScanSkillVersionJob.jobName]: { stoppable: true, retryable: true },
  [ClassifySkillTopicsJob.jobName]: { stoppable: true, retryable: true },
  [CaptureSkillVersionJob.jobName]: { retryable: true },
  [ComputeArchitectureDriftJob.jobName]: { retryable: true },
  [FollowGithubPushJob.jobName]: { retryable: true },
  [PruneAssistantSandboxesJob.jobName]: { retryable: true },
  [PruneConventionEvalSandboxesJob.jobName]: { retryable: true },
  [PruneRequirementReviewSandboxesJob.jobName]: { retryable: true },
  [PruneWebhookDeliveriesJob.jobName]: { retryable: true },
  [SendMailJob.jobName]: { retryable: true },
  // The ones below end their row with the job: it is launched again from its own screen.
  [ImportGithubCodeMapJob.jobName]: { stoppable: true, abandon: abandonImport },
  [RunConventionEvalJob.jobName]: { stoppable: true, abandon: abandonEval },
  [DeliverWebhookJob.jobName]: { abandon: abandonDelivery },
  [ProposeCodeRulesJob.jobName]: { abandon: abandonRun },
  [JudgeRequirementsJob.jobName]: { abandon: abandonRun },
}

export function controlOf(name: string): JobControl {
  return Object.hasOwn(CONTROLS, name) ? CONTROLS[name] : {}
}

async function abandonImport(data: ImportGithubCodeMapJobData): Promise<void> {
  await CodeMap.query()
    .where('id', data.codeMapId)
    .whereIn('status', [CodeMapStatus.Pending, CodeMapStatus.Running])
    .update({ status: CodeMapStatus.Failed, failureReason: GITHUB_IMPORT_FAILURES.stopped })
}

async function abandonEval(data: { runId: number }): Promise<void> {
  const run = await ConventionEvalRun.find(data.runId)
  if (!run) return
  await ConventionEvalRun.query().where('id', run.id).where('status', EvalRunStatus.Queued).update({
    status: EvalRunStatus.Cancelled,
    failureReason: EvalFailureReason.Stopped,
    endedAt: new Date(),
  })
  await releaseEvalLock(run.userId, String(run.id))
}

/** An active run left without its job would keep its project from starting another. */
async function abandonRun(data: { runId: number }): Promise<void> {
  await finishRun(data.runId, AiRunStatus.Cancelled)
}

/** Counts nothing against the endpoint: it was not called, or not for the last time. */
async function abandonDelivery(data: DeliverWebhookJobData): Promise<void> {
  await WebhookDelivery.query()
    .where('id', data.deliveryId)
    .where('sends', data.send)
    .whereIn('status', [WebhookDeliveryStatus.Queued, WebhookDeliveryStatus.Retrying])
    .update({ status: WebhookDeliveryStatus.Failed, failure: WebhookFailure.Cancelled })
}
