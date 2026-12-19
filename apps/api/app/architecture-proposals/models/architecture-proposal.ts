import { BaseModel, belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import type { DateTime } from 'luxon'
import type { ProposalOrigin, ProposalStatus } from '#app/architecture-proposals/constants/proposal'
import ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import CodeMap from '#app/code-maps/models/code-map'

/**
 * A batch of changes to a project's architecture model, sent by a coding agent or by the drift of
 * a code map, owned by the project's owner. Written only through
 * `app/architecture-proposals/services/proposal-writes.ts` and the review services.
 */
export default class ArchitectureProposal extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare projectId: number

  /** The project's owner. */
  @column()
  declare userId: number

  @column()
  declare origin: ProposalOrigin

  @column()
  declare status: ProposalStatus

  /** The sender's own words, a stranger's text: shown as plain text only. */
  @column()
  declare summary: string

  /** The API token an agent sent it with; null once the token is revoked. */
  @column()
  declare apiTokenId: number | null

  /** The token's name when it was sent, kept after the token is revoked. */
  @column()
  declare agentLabel: string | null

  @column()
  declare codeMapId: number | null

  /** The map a code proposal's drift was computed from (O3). */
  @column()
  declare baseCodeMapId: number | null

  @column()
  declare branch: string | null

  /**
   * The repository of a code proposal's map, kept after the map is deleted: with `branch`, the
   * lane of the drift (O3). Null for an agent's proposal, or a map that names no repository.
   */
  @column()
  declare repositoryUrl: string | null

  @column()
  declare commitSha: string | null

  /**
   * For `origin: code`, the operations of the drift left out past the batch's size. Only
   * `truncated > 0` matters: while the lane's latest code proposal holds some, the next drift is
   * computed from its base again, so they are proposed once this one is settled; a computation
   * from that base that stores nothing with nothing left out sets it back to 0, and so does the
   * loss of that base (`truncatedLost`). The value itself is informative. 0 for an agent's.
   */
  @column()
  declare truncated: number

  /** The project's model revision when it was stored; null for an empty model. */
  @column({ consume: (value: string | number | null) => (value === null ? null : Number(value)) })
  declare modelRevision: number | null

  @column.dateTime()
  declare settledAt: DateTime | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @hasMany(() => ArchitectureProposalItem)
  declare items: HasMany<typeof ArchitectureProposalItem>

  /** The map a code proposal's drift was computed at; none once that map is deleted. */
  @belongsTo(() => CodeMap)
  declare codeMap: BelongsTo<typeof CodeMap>
}
