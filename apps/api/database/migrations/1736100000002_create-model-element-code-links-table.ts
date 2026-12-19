import { BaseSchema } from '@adonisjs/lucid/schema'
import { MODEL_COLUMN_LENGTHS } from '#app/model/constants/model'

/**
 * The code an element of the model stands for, as patterns over the code keys of a code map
 * (`match`: one of `MODEL_CODE_LINK_MATCHES`, only `exact` written). Created empty; written by
 * `app/model/services/element-code-links.ts` only (see `ModelElementCodeLink`).
 */
export default class extends BaseSchema {
  protected tableName = 'model_element_code_links'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id')
      table
        .integer('model_element_id')
        .notNullable()
        .references('id')
        .inTable('model_elements')
        .onDelete('CASCADE')
      table
        .integer('project_id')
        .notNullable()
        .references('id')
        .inTable('projects')
        .onDelete('CASCADE')
      table.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE')
      table.string('code_key_pattern', MODEL_COLUMN_LENGTHS.codeKeyPattern).notNullable()
      table.string('match', MODEL_COLUMN_LENGTHS.match).notNullable()
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.timestamp('updated_at', { useTz: true }).notNullable()
      table.unique(['model_element_id', 'code_key_pattern', 'match'])
      table.index('project_id')
      table.index('user_id')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
