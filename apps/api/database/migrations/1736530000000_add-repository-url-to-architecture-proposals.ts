import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The repository of a code proposal's map, kept on the proposal: with its branch, the lane of the
 * drift (one code proposal waits per project, repository and branch, O3), which outlives the map
 * (`code_map_id` goes to null when the map is deleted). Null for an agent's proposal, or a map
 * that names no repository. Filled for the code proposals already stored from their map.
 */
export default class extends BaseSchema {
  protected tableName = 'architecture_proposals'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.string('repository_url', 1024).nullable()
    })
    this.defer(async (db) => {
      await db.rawQuery(
        `update architecture_proposals as p
            set repository_url = m.repository_url
           from code_maps as m
          where p.code_map_id = m.id and p.origin = 'code'`,
      )
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('repository_url')
    })
  }
}
