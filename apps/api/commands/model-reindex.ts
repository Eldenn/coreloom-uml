import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class ModelReindex extends BaseCommand {
  static commandName = 'model:reindex'
  static description =
    'Rebuild the index of which views draw which elements of the architecture model'

  static options: CommandOptions = {
    startApp: true,
  }

  @flags.number({ description: 'Only this project (its id)' })
  declare project?: number

  async run() {
    const { projectsWithArchitectures, reindexProject, unindexOutsideProjects } = await import(
      '#app/model/services/model-reindex'
    )
    const projectIds =
      this.project === undefined ? await projectsWithArchitectures() : [this.project]
    let views = 0
    let rows = 0
    for (const projectId of projectIds) {
      const indexed = await reindexProject(projectId)
      views += indexed.views
      rows += indexed.rows
    }
    const outside = this.project === undefined ? await unindexOutsideProjects() : 0
    this.logger.success(
      `${projectIds.length} project(s), ${views} view(s) read, ${rows} appearance(s) indexed` +
        (outside ? `, ${outside} row(s) of views outside any project removed` : ''),
    )
  }
}
