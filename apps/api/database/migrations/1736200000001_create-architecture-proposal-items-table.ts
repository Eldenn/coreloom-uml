import { BaseSchema } from '@adonisjs/lucid/schema'
import { PROPOSAL_COLUMN_LENGTHS } from '#app/architecture-proposals/constants/proposal'

/**
 * The operations of a proposal, one row each, in the order sent (`position`). `fingerprint_hash`
 * (sha256 of `changeFingerprint`, existing elements named by id) finds the same operation pending
 * in the project (the owner's refusals are kept apart, in `architecture_proposal_refusals`). The
 * model rows and the view an operation targets are kept by id (`SET NULL` when they go: the
 * accept then fails `not_found`), and `key_refs` names, for each key the operation sent that was an
 * element of the model then, that element's id, so a key changed by the owner since is read as the
 * element's key now. The proposal and the element it names are foreign keys on `(project_id, id)`,
 * so the database itself refuses one of another project (`model_relations` has no such key: the
 * relation's is a plain one, and `model-writes.ts` keeps relations in their project).
 */
export default class extends BaseSchema {
  protected tableName = 'architecture_proposal_items'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id')
      table.integer('architecture_proposal_id').notNullable()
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
      table.integer('element_id').nullable()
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
      /** The views its accept wrote, with the version each write gave: `[{ diagramId, version }]`. */
      table.jsonb('written_views').notNullable().defaultTo('[]')
      table.string('status', PROPOSAL_COLUMN_LENGTHS.status).notNullable()
      table.string('failure', PROPOSAL_COLUMN_LENGTHS.failure).nullable()
      table.jsonb('problems').nullable()
      /** Refused by the owner itself (not with what it needed): "Propose again" applies to it. */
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
    this.schema.raw(`
      ALTER TABLE architecture_proposal_items
        ADD CONSTRAINT architecture_proposal_items_project_proposal_foreign
        FOREIGN KEY (project_id, architecture_proposal_id)
        REFERENCES architecture_proposals (project_id, id) ON DELETE CASCADE,
        ADD CONSTRAINT architecture_proposal_items_project_element_foreign
        FOREIGN KEY (project_id, element_id) REFERENCES model_elements (project_id, id)
        ON DELETE SET NULL (element_id)
    `)
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
