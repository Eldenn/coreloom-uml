import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The repository of a code proposal's map, kept on the proposal: with its branch, the lane of the
 * drift (one code proposal waits per project, repository and branch, O3), which outlives the map
 * (`code_map_id` goes to null when the map is deleted). Stored in its lane form (a GitHub address
 * canonical and lower-cased, anything else as it is: `laneRepository` today, frozen below as it
 * was when this migration was written). Null for an agent's proposal, or a map that names no
 * repository.
 *
 * Filled for the code proposals already stored from their map. A code proposal whose map is
 * already gone keeps a null repository, a lane of its own: accepted, the drift being behind
 * feature flags with no production data yet.
 *
 * `truncated`: the operations a drift left out past the batch's size. Only `truncated > 0`
 * matters (the lane's next drift is computed from the same base, so they come again; a
 * computation from that base that stores nothing with nothing left out sets it back to 0); the
 * value itself is informative.
 */

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const NAME = /^[A-Za-z0-9._-]{1,100}$/

/** `parseGithubRepository(url)?.url.toLowerCase() ?? url`, as of this migration. */
function laneRepository(input: string): string {
  const value = input.trim()
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return input
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return input
  if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') return input
  if (url.username || url.password || url.port || url.search || url.hash) return input
  const parts = url.pathname.replace(/\/+$/, '').split('/').slice(1)
  if (parts.length !== 2) return input
  const [owner, rawName] = parts as [string, string]
  const name = rawName.replace(/\.git$/, '')
  if (!OWNER.test(owner) || !NAME.test(name) || name === '.' || name === '..') return input
  return `https://github.com/${owner}/${name}`.toLowerCase()
}

export default class extends BaseSchema {
  protected tableName = 'architecture_proposals'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.string('repository_url', 1024).nullable()
      table.integer('truncated').notNullable().defaultTo(0)
    })
    this.defer(async (db) => {
      const rows: { id: number; repository_url: string }[] = await db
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
