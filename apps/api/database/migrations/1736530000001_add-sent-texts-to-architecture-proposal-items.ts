import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The free texts of an operation as its source sent them (an element's label, description and
 * technology, a relation's technology), apart from `change`, which the owner edits: "Draft the
 * texts" writes only a text still as sent, or empty, never one the owner wrote. Null for the
 * operations stored before: none of their texts is known to be the source's, so only an empty
 * one is drafted.
 */
export default class extends BaseSchema {
  protected tableName = 'architecture_proposal_items'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.jsonb('sent_texts').nullable()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('sent_texts')
    })
  }
}
