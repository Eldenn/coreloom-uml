import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A revision on each element of the architecture model: a value of `model_revision_seq`, taken
 * again by `app/model/services/model-writes.ts` on every insert and update. The sequence is shared
 * by every project, so values only grow across the instance and a project's model revision is the
 * highest revision of its elements; a tab that sends back the revision it loaded learns which keys
 * changed since. The default covers rows inserted without the service.
 */
export default class extends BaseSchema {
  protected tableName = 'model_elements'

  async up() {
    this.schema.raw('CREATE SEQUENCE model_revision_seq AS bigint')
    this.schema.alterTable(this.tableName, (table) => {
      table
        .bigInteger('revision')
        .notNullable()
        .defaultTo(this.raw("nextval('model_revision_seq')"))
      table.index(['project_id', 'revision'])
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropIndex(['project_id', 'revision'])
      table.dropColumn('revision')
    })
    this.schema.raw('DROP SEQUENCE model_revision_seq')
  }
}
