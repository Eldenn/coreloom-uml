import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * An architecture generated from the code (the "Code" architecture of a project: C4 views built
 * from its newest map's code graph) says so in `generated_from` (`'code'`); null for every
 * architecture someone draws. A project holds at most one generated architecture.
 */
export default class extends BaseSchema {
  protected tableName = 'architectures'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.string('generated_from', 16).nullable()
    })
    this.schema.raw(
      'CREATE UNIQUE INDEX architectures_generated_project_unique ON architectures (project_id, generated_from) WHERE generated_from IS NOT NULL',
    )
  }

  async down() {
    this.schema.raw('DROP INDEX IF EXISTS architectures_generated_project_unique')
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('generated_from')
    })
  }
}
