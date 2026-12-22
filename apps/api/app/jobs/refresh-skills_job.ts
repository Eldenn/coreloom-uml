import app from '@adonisjs/core/services/app'
import { Job } from '@nemoventures/adonis-jobs'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import ClassifySkillTopicsJob from '#app/jobs/classify-skill-topics_job'
import { stoppable } from '#app/queue-jobs/services/job-stop'
import { queueSkillScans } from '#app/skills/services/skill-scans'
import { refreshCatalog } from '#app/skills/services/skills-catalog'
import SkillsEvents from '#app/skills/services/skills-events'
import { releaseSkillsRefresh } from '#app/skills/services/skills-refresh-lock'
import { renderReport } from '#app/skills/services/skills-search'
import env from '#start/env'

/**
 * The weekly search that feeds the skills catalog (see `skills-catalog.ts`). Scheduled by
 * `node ace skills:setup` when SKILLS_REFRESH_ENABLED is true; `node ace skills:refresh` runs
 * the same search right away, and the admin asks for one from the Skills screen
 * (`POST /admin/skills/refresh`).
 */
export type RefreshSkillsJobData = Record<string, never>

export default class RefreshSkillsJob extends Job<RefreshSkillsJobData, void> {
  static options: BullJobsOptions = {
    attempts: 3,
    backoff: { type: 'exponential', delay: 60_000 },
  }

  async process(): Promise<void> {
    const report = await stoppable(this.job, (signal) =>
      refreshCatalog({ githubToken: env.get('SKILLS_GITHUB_TOKEN'), signal }),
    )
    this.logger.info({ report }, `skills catalog refreshed: ${renderReport(report)}`)
    // The new copies, and those whose scan failed, are scanned by the skill-scanner worker.
    const scans = await queueSkillScans()
    this.logger.info({ scans }, 'skill copies queued for a scan')
    // The skill tagger embeds the new and changed skills and tags the catalog again.
    await ClassifySkillTopicsJob.dispatch({})
    // Open Skills screens reload (see `GET /skills/events`).
    await (await app.container.make(SkillsEvents)).publish('catalog.refreshed')
    await releaseSkillsRefresh()
  }

  async onFailed(): Promise<void> {
    await releaseSkillsRefresh()
    this.logger.error({ err: this.error }, 'skills catalog refresh failed after all retries')
  }
}
