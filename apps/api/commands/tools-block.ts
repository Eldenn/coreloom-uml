import { args, BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class ToolsBlock extends BaseCommand {
  static commandName = 'tools:block'
  static description = 'Keep a catalog tool from being attached (or allow it again with --unblock)'

  static options: CommandOptions = {
    startApp: true,
  }

  @args.string({
    description: 'The tool’s name in the MCP registry, such as io.github.acme/issues',
  })
  declare name: string

  @flags.string({ description: 'Why it is blocked' })
  declare reason?: string

  @flags.boolean({ description: 'Allow it again' })
  declare unblock?: boolean

  async run() {
    const { setToolBlocked } = await import('#app/tools/services/tools-catalog')
    const found = await setToolBlocked({ registryName: this.name }, !this.unblock, this.reason)
    if (!found) {
      this.logger.error(`No tool "${this.name}" in the catalog`)
      this.exitCode = 1
      return
    }
    this.logger.success(`${this.name} ${this.unblock ? 'unblocked' : 'blocked'}`)
  }
}
