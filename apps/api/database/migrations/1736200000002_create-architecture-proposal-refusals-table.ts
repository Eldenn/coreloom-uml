import { BaseSchema } from '@adonisjs/lucid/schema'
import { PROPOSAL_COLUMN_LENGTHS } from '#app/architecture-proposals/constants/proposal'

/**
 * The owner's refusals of proposed operations, by fingerprint (the sha256 of `changeFingerprint`,
 * existing elements named by id), one per project and fingerprint: a later batch of any source
 * drops the same operation until "Propose again" deletes the row. Kept apart from the operations,
 * so pruning the oldest ended proposals never lifts a refusal. A refused update that only sends
 * texts blocks while its target is as it was when refused: `element_id` and `element_revision`
 * for an element, `relation_id` and `relation_state` (its label, technology and interaction, as
 * JSON) for a relation; both null for any other refusal, which blocks until "Propose again".
 */
export default class extends BaseSchema {
  protected tableName = 'architecture_proposal_refusals'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id')
      table
        .integer('project_id')
        .notNullable()
        .references('id')
        .inTable('projects')
        .onDelete('CASCADE')
      table.string('fingerprint_hash', PROPOSAL_COLUMN_LENGTHS.fingerprintHash).notNullable()
      table.integer('element_id').nullable()
      table.bigInteger('element_revision').nullable()
      table
        .integer('relation_id')
        .nullable()
        .references('id')
        .inTable('model_relations')
        .onDelete('CASCADE')
      table.text('relation_state').nullable()
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.timestamp('updated_at', { useTz: true }).notNullable()
      table.unique(['project_id', 'fingerprint_hash'])
      table.index('element_id')
      table.index('relation_id')
    })
    this.schema.raw(`
      ALTER TABLE architecture_proposal_refusals
        ADD CONSTRAINT architecture_proposal_refusals_project_element_foreign
        FOREIGN KEY (project_id, element_id) REFERENCES model_elements (project_id, id)
        ON DELETE CASCADE
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
