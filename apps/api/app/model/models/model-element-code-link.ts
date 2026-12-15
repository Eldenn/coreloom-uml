import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DateTime } from 'luxon'
import type { ModelCodeLinkMatch } from '#app/model/constants/model'

/**
 * The code an element of the model stands for: a pattern over the code keys of the project's code
 * maps (`packages/codemap`, version 2), matched whole (`exact`) or as a start (`prefix`). The keys
 * it is meant to hold:
 * - an application `app:apps/api` (`app:.` at the repository root) or a business domain
 *   `domain:apps/api/app/projects`, matched `exact`, for a container or a component;
 * - a folder `apps/api/app/projects/`, matched `prefix`, for every file and symbol under it
 *   (`path`, `path#Name`, `path#Class.method`);
 * - a file `path` or a symbol `path#Name`, matched `exact`;
 * - the routes or tables of an application (`route:apps/api `, `table:apps/api `, with the space
 *   that ends their scope), matched `prefix`, or one of them (`route:apps/api GET /projects/:id`,
 *   `table:apps/api projects`), matched `exact`;
 * - an outside service `external:redis` or package `module:zod`, matched `exact`, for an external
 *   system.
 * No glob syntax: code keys may hold spaces, `#`, `:` and `/`.
 *
 * The table is created empty: no route and no service writes it yet. The code-understanding
 * redesign fills it; it goes with its element.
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
