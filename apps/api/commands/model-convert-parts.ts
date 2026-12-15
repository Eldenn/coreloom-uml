import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class ModelConvertParts extends BaseCommand {
  static commandName = 'model:convert-parts'
  static description =
    'Store the parts of views decisions name as the architecture model elements they name, for the linked architectures'

  static options: CommandOptions = {
    startApp: true,
  }

  @flags.number({ description: 'Only this project (its id)' })
  declare project?: number

  async run() {
    const { convertProjectParts } = await import('#app/decisions/services/part-conversion')
    const { projectsWithArchitectures } = await import('#app/model/services/model-reindex')
    const projectIds =
      this.project === undefined ? await projectsWithArchitectures() : [this.project]
    let architectures = 0
    let parts = 0
    for (const projectId of projectIds) {
      const converted = await convertProjectParts(projectId)
      architectures += converted.architectures
      parts += converted.parts
    }
    this.logger.success(
      `${projectIds.length} project(s), ${architectures} linked architecture(s) read, ${parts} part(s) converted`,
    )
  }
}
