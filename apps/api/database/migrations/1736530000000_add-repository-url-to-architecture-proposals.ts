import { BaseSchema } from '@adonisjs/lucid/schema'
import { laneRepository } from '#app/architecture-proposals/services/proposal-lanes'

/**
 * The repository of a code proposal's map, kept on the proposal: with its branch, the lane of the
 * drift (one code proposal waits per project, repository and branch, O3), which outlives the map
 * (`code_map_id` goes to null when the map is deleted). Stored in its lane form
 * (`laneRepository`: a GitHub address canonical and lower-cased, anything else as it is). Null
 * for an agent's proposal, or a map that names no repository.
 *
 * Filled for the code proposals already stored from their map. A code proposal whose map is
 * already gone keeps a null repository, a lane of its own: accepted, the drift being behind
 * feature flags with no production data yet.
 */
export default class extends BaseSchema {
  protected tableName = 'architecture_proposals'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.string('repository_url', 1024).nullable()
      // Operations of the drift left out past the batch's size: while a lane's latest code
      // proposal holds some, the next drift is computed from the same base, so they come again.
      table.integer('truncated').notNullable().defaultTo(0)
    })
    this.defer(async (db) => {
      const rows: { id: number; repository_url: string | null }[] = await db
        .from('architecture_proposals as p')
        .join('code_maps as m', 'm.id', 'p.code_map_id')
        .where('p.origin', 'code')
        .whereNotNull('m.repository_url')
        .select('p.id', 'm.repository_url')
      for (const row of rows) {
        await db
          .from('architecture_proposals')
          .where('id', row.id)
          .update({ repository_url: laneRepository(row.repository_url) })
      }
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('repository_url')
      table.dropColumn('truncated')
    })
  }
}
