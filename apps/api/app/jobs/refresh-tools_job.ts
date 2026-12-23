import { Job } from '@nemoventures/adonis-jobs'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import { stoppable } from '#app/queue-jobs/services/job-stop'
import { refreshToolCatalog, renderToolReport } from '#app/tools/services/tools-catalog'
import { releaseToolsRefresh } from '#app/tools/services/tools-refresh-lock'

/**
 * The weekly read of the official MCP registry that feeds the tool catalog (see
 * `tools-catalog.ts`). Scheduled by `node ace tools:setup` when TOOLS_REFRESH_ENABLED is true;
 * `node ace tools:refresh` runs the same read right away, and the admin asks for one with
 * `POST /admin/tools/refresh`.
 */
export type RefreshToolsJobData = Record<string, never>

export default class RefreshToolsJob extends Job<RefreshToolsJobData, void> {
  static options: BullJobsOptions = {
    attempts: 3,
    backoff: { type: 'exponential', delay: 60_000 },
  }

  async process(): Promise<void> {
    const report = await stoppable(this.job, (signal) => refreshToolCatalog({ signal }))
    this.logger.info({ report }, `tool catalog refreshed: ${renderToolReport(report)}`)
    await releaseToolsRefresh()
  }

  async onFailed(): Promise<void> {
    await releaseToolsRefresh()
    this.logger.error({ err: this.error }, 'tool catalog refresh failed after all retries')
  }
}
