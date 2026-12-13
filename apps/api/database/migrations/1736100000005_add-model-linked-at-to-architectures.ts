import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * When an architecture's views were linked to its project's architecture model. Only a linked
 * architecture (in a project, owner with `architecture-model` on) has its C4 and sequence views
 * read through the model and written back to it. Set when an architecture is created in a project
 * with the flag on; existing architectures stay unlinked until they are adopted, and moving one to
 * another project or out of any clears it.
 */
export default class extends BaseSchema {
  protected tableName = 'architectures'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.timestamp('model_linked_at', { useTz: true }).nullable()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('model_linked_at')
    })
  }
}
