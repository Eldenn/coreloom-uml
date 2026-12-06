import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class ToolsRefresh extends BaseCommand {
  static commandName = 'tools:refresh'
  static description = 'Read the official MCP registry now and update the tool catalog'

  static options: CommandOptions = {
    startApp: true,
  }

  async run() {
    const { refreshToolCatalog, renderToolReport } = await import(
      '#app/tools/services/tools-catalog'
    )
    try {
      const report = await refreshToolCatalog({
        onProgress: (message) => this.logger.info(message),
      })
      this.logger.success(renderToolReport(report))
    } catch (error) {
      this.logger.error(error instanceof Error ? error.message : String(error))
      this.exitCode = 1
    }
  }
}
