import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'
import type { ModelCodeLinkMatch } from '#app/model/constants/model'

/**
 * The code an element of the model stands for: a pattern over the code keys of the project's code
 * maps (`packages/codemap`, version 2), never tied to one map. A pattern is one of:
 * - an application `app:apps/api` (`app:.` at the repository root), for a container;
 * - a business domain `domain:apps/api/app/projects`, for a component;
 * - a file `apps/api/app/projects/services/owned-project.ts`, for finer grain.
 * It covers what lies inside its folder or is its file (symbols included), and a route, a table
 * or an outside service through the edges from covered code; the deepest pattern wins
 * (`codeOwners` of `packages/codemap`).
 *
 * Stored with `match = 'exact'` only: `prefix` stays among the column's values for a later
 * version, and is refused in this one (by the route, and by an accepted `link_code`). Written
 * only by `app/model/services/element-code-links.ts`, which keeps two elements of a project from
 * holding the same pattern (under the project's row lock: no unique index spans elements). It
 * goes with its element; a key change leaves it, since it holds the element's id.
 */
export default class ModelElementCodeLink extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare modelElementId: number

  @column()
  declare projectId: number

  @column()
  declare userId: number

  @column()
  declare codeKeyPattern: string

  @column()
  declare match: ModelCodeLinkMatch

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime
}
