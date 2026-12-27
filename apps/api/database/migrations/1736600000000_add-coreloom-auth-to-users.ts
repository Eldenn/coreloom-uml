import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * `logto_id` is the person's id at Coreloom Auth. `is_admin` only counts when people sign in there:
 * the default account of the environment is the admin otherwise.
 */
export default class extends BaseSchema {
  protected tableName = 'users'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.string('logto_id').nullable().unique()
      table.boolean('is_admin').notNullable().defaultTo(false)
    })
    // One admin at most, even when two people sign in first at the same time.
    this.schema.raw('CREATE UNIQUE INDEX users_one_admin ON users (is_admin) WHERE is_admin')
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropIndex(['is_admin'], 'users_one_admin')
      table.dropColumns('logto_id', 'is_admin')
    })
  }
}
