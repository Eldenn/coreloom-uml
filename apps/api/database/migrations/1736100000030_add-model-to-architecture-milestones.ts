import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The architecture model of the milestone's project when the milestone was taken (an
 * `ArchitectureModel` of `@coreloom-uml/uml`: elements and relations by key), kept to compare with
 * the model as it is now. Null for a milestone taken before, outside a project, of an architecture
 * not linked to the model or while `architecture-model` was off. A restore never writes it back.
 */
export default class extends BaseSchema {
  protected tableName = 'architecture_milestones'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.jsonb('model').nullable()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('model')
    })
  }
}
