import { args, BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class ToolsReview extends BaseCommand {
  static commandName = 'tools:review'
  static description =
    'Approve the latest version of a catalog tool so agent conventions can attach it (or reject it with --reject)'

  static options: CommandOptions = {
    startApp: true,
  }

  @args.string({
    description: 'The tool’s name in the MCP registry, such as io.github.acme/issues',
  })
  declare name: string

  @flags.boolean({ description: 'Reject it instead' })
  declare reject?: boolean

  @flags.string({ description: 'Why' })
  declare reason?: string

  async run() {
    const { latestVersionByName, reviewToolVersion } = await import(
      '#app/tools/services/tools-catalog'
    )
    const { ToolVersionStatus } = await import('#app/tools/constants/tool')
    const found = await latestVersionByName(this.name)
    if (!found) {
      this.logger.error(`No tool "${this.name}" in the catalog`)
      this.exitCode = 1
      return
    }
    const status = this.reject ? ToolVersionStatus.Rejected : ToolVersionStatus.Approved
    const outcome = await reviewToolVersion(found.version.id, status, null, this.reason)
    if ('unsupported' in outcome) {
      this.logger.error(
        `${this.name}@${found.version.version} is not a tool: ${outcome.unsupported}`,
      )
      this.exitCode = 1
      return
    }
    if ('notFound' in outcome) {
      this.exitCode = 1
      return
    }
    if (status === ToolVersionStatus.Approved) {
      const tool = outcome.version.definition
      this.logger.info(`${tool?.kind} ${tool?.slug}: ${JSON.stringify(tool)}`)
    }
    this.logger.success(`${this.name}@${found.version.version} ${status}`)
  }
}
