import { BaseModel, belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import Project from '#app/projects/models/project'

/** Postgres answers `bigint` as a string; GitHub's ids fit a JS number. */
const bigint = { consume: (value: string | number) => Number(value) }

/** The one project and repository an agent's API key was made for. */
export default class GithubAgentKey extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  /** The API key (`auth_access_tokens`): deleting it deletes this row. */
  @column()
  declare tokenId: number

  @column()
  declare projectId: number

  @column(bigint)
  declare repositoryId: number

  @column()
  declare repositoryOwner: string

  @column()
  declare repositoryName: string

  @belongsTo(() => Project)
  declare project: BelongsTo<typeof Project>
}
