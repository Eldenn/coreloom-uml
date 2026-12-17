import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { DraftTeam, TeamMode } from '@coreloom-uml/catalog'
import type { DateTime } from 'luxon'
import type AgentConfigRole from '#app/agent-configs/models/agent-config-role'

/** A team of a configuration's roles. Its members are the roles whose `teamId` names it. */
export default class AgentConfigTeam extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare agentConfigId: number

  /** Unique within its configuration; from the name it was created with, then never changed. */
  @column()
  declare slug: string

  @column()
  declare name: string

  @column()
  declare purpose: string

  @column()
  declare mode: TeamMode

  /** One of its own roles, or null once that role is gone. */
  @column()
  declare leadRoleId: number | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  /** The catalog's team, from the configuration's roles in id order. */
  toTeam(roles: readonly AgentConfigRole[]): DraftTeam {
    const own = roles.filter((role) => role.teamId === this.id)
    return {
      slug: this.slug,
      name: this.name,
      purpose: this.purpose,
      mode: this.mode,
      lead: own.find((role) => role.id === this.leadRoleId)?.slug ?? null,
      members: own.filter((role) => role.id !== this.leadRoleId).map((role) => role.slug),
    }
  }
}
