import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * What lets an owner's coding agents act on GitHub. `github_user_tokens` holds the owner's user
 * token and its refresh token, sealed by the `agentSecrets` encrypter, one row per account.
 * `github_agent_keys` binds an API key to the one project and repository it was made for; a key
 * lives only as long as the row of the GitHub account it was made under.
 *
 * `down` drops the tokens without revoking them on GitHub.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('github_user_tokens', (table) => {
      table.increments('id').notNullable()
      table
        .integer('user_id')
        .notNullable()
        .unique()
        .references('id')
        .inTable('users')
        .onDelete('CASCADE')
      table.bigInteger('github_user_id').notNullable()
      table.string('github_login', 39).notNullable()
      table.text('sealed_tokens').notNullable()
      // Raised by every write: a refresh writes its pair only over the version it read, so it
      // never overwrites a newer connection, and a deleted row stays deleted.
      table.integer('version').notNullable().defaultTo(1)
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.timestamp('updated_at', { useTz: true }).notNullable()
      table.index(['github_user_id'])
    })

    this.schema.createTable('github_agent_keys', (table) => {
      table.increments('id').notNullable()
      table
        .integer('token_id')
        .notNullable()
        .unique()
        .references('id')
        .inTable('auth_access_tokens')
        .onDelete('CASCADE')
      table
        .integer('project_id')
        .notNullable()
        .references('id')
        .inTable('projects')
        .onDelete('CASCADE')
      table.bigInteger('repository_id').notNullable()
      table.string('repository_owner', 39).notNullable()
      table.string('repository_name', 100).notNullable()
      table.index(['project_id'])
    })
  }

  async down() {
    this.schema.dropTable('github_agent_keys')
    this.schema.dropTable('github_user_tokens')
  }
}
