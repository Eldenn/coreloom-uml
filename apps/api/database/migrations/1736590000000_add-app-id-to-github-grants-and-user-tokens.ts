import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The GitHub App a repository grant or an owner's authorization was obtained through: neither
 * works with another App's credentials. Null for a row written before this column, or by the
 * previous code while both run: it is taken as the current App's.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('github_repository_grants', (table) => {
      table.bigInteger('app_id').nullable()
    })
    this.schema.alterTable('github_user_tokens', (table) => {
      table.bigInteger('app_id').nullable()
    })
  }

  async down() {
    this.schema.alterTable('github_user_tokens', (table) => {
      table.dropColumn('app_id')
    })
    this.schema.alterTable('github_repository_grants', (table) => {
      table.dropColumn('app_id')
    })
  }
}
