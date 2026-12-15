import { BaseSchema } from '@adonisjs/lucid/schema'
import { PROPOSAL_COLUMN_LENGTHS } from '#app/architecture-proposals/constants/proposal'

/**
 * The operations of a proposal, one row each, in the order sent (`position`). `fingerprint_hash`
 * (sha256 of `changeFingerprint`, existing elements named by id) finds the same operation pending
 * or refused in the project. The model rows and the view an operation targets are kept by id
 * (`SET NULL` when they go: the accept then fails `not_found`), and `key_refs` names, for each key
 * the operation sent that was an element of the model then, that element's id, so a key changed
 * by the owner since is read as the element's key now.
 */
export default class extends BaseSchema {
  protected tableName = 'architecture_proposal_items'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id')
      table
        .integer('architecture_proposal_id')
        .notNullable()
        .references('id')
        .inTable('architecture_proposals')
        .onDelete('CASCADE')
      table
        .integer('project_id')
        .notNullable()
        .references('id')
        .inTable('projects')
        .onDelete('CASCADE')
      table.integer('position').notNullable()
      table.string('op', PROPOSAL_COLUMN_LENGTHS.op).notNullable()
      table.jsonb('change').notNullable()
      table.string('fingerprint_hash', PROPOSAL_COLUMN_LENGTHS.fingerprintHash).notNullable()
      table.jsonb('key_refs').notNullable()
      table
        .integer('element_id')
        .nullable()
        .references('id')
        .inTable('model_elements')
        .onDelete('SET NULL')
      table
        .integer('relation_id')
        .nullable()
        .references('id')
        .inTable('model_relations')
        .onDelete('SET NULL')
      table
        .integer('diagram_id')
        .nullable()
        .references('id')
        .inTable('diagrams')
        .onDelete('SET NULL')
      /** The target element's revision, or the view's version, when the proposal was stored. */
      table.bigInteger('base').nullable()
      /** The target element or relation as it was when the proposal was stored. */
      table.jsonb('before').nullable()
      /** The ids of the items of the same proposal this one needs accepted first. */
      table.jsonb('depends_on').notNullable()
      table.string('status', PROPOSAL_COLUMN_LENGTHS.status).notNullable()
      table.string('failure', PROPOSAL_COLUMN_LENGTHS.failure).nullable()
      table.jsonb('problems').nullable()
      /** A refusal of the owner that keeps the same operation out until "Propose again". */
      table.boolean('blocks_resend').notNullable().defaultTo(false)
      table.timestamp('decided_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.timestamp('updated_at', { useTz: true }).notNullable()
      table.unique(['architecture_proposal_id', 'position'])
      table.index(['project_id', 'fingerprint_hash'])
      table.index(['project_id', 'status'])
      table.index('element_id')
      table.index('relation_id')
      table.index('diagram_id')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
