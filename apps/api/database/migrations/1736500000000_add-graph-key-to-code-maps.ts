import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A map's code graph (`buildArchitectureGraph`) is a second gzipped file in Drive, beside the
 * map's: `graph_key` names it, null until it is computed (maps stored before, or while the
 * `code-graph` flag was off for the owner: the graph route computes it on its first read).
 * `graph_failure` says why a graph computed for the map was refused before it was stored (its
 * schema, its size: `CodeGraphFailure`), so that a read answers that instead of computing it again.
 */
export default class extends BaseSchema {
  protected tableName = 'code_maps'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.string('graph_key', 255).nullable()
      table.string('graph_failure', 32).nullable()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('graph_failure')
      table.dropColumn('graph_key')
    })
  }
}
