import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class ToolsSetup extends BaseCommand {
  static commandName = 'tools:setup'
  static description =
    'Schedule the weekly read of the official MCP registry that feeds the tool catalog'

  static options: CommandOptions = {
    startApp: true,
  }

  async run() {
    const { default: env } = await import('#start/env')
    const { TOOLS_REFRESH_SCHEDULE } = await import('#app/tools/constants/tool')
    const { JobScheduler } = await import('@nemoventures/adonis-jobs')
    const { default: RefreshToolsJob } = await import('#app/jobs/refresh-tools_job')

    if (env.get('TOOLS_REFRESH_ENABLED')) {
      await JobScheduler.schedule({
        key: TOOLS_REFRESH_SCHEDULE.key,
        repeat: { pattern: TOOLS_REFRESH_SCHEDULE.pattern, tz: 'UTC' },
        job: RefreshToolsJob,
        data: {},
      })
      this.logger.success(`MCP registry read scheduled (${TOOLS_REFRESH_SCHEDULE.pattern} UTC)`)
    } else if (await JobScheduler.remove(TOOLS_REFRESH_SCHEDULE.key)) {
      this.logger.info('TOOLS_REFRESH_ENABLED is off: the MCP registry read is no longer scheduled')
    } else {
      this.logger.info('TOOLS_REFRESH_ENABLED is off: the MCP registry read is not scheduled')
    }
  }
}
