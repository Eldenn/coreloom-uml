import { BaseModel, column, hasMany } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import {
  type AgentTool,
  type ToolEnv,
  type ToolHeader,
  ToolKind,
  type ToolPackage,
  type ToolSource,
} from '@coreloom-uml/catalog'
import type { DateTime } from 'luxon'
import AgentConfigToolValue from '#app/agent-configs/models/agent-config-tool-value'

const json = { prepare: (value: unknown) => JSON.stringify(value) }
const nullableJson = {
  prepare: (value: unknown) => (value === null ? null : JSON.stringify(value)),
}

/**
 * A tool of a configuration: an MCP server, rendered into each target's settings, an HTTP API or a
 * command line tool (`AgentTool`). The columns a kind has no use for stay empty (`[]` or null).
 */
export default class AgentConfigTool extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare agentConfigId: number

  /** Unique within its configuration: the server's name in every settings file. */
  @column()
  declare slug: string

  @column()
  declare name: string

  @column()
  declare kind: ToolKind

  @column()
  declare source: ToolSource

  @column()
  declare instructions: string | null

  @column(json)
  declare env: ToolEnv[]

  @column(json)
  declare headers: ToolHeader[]

  @column(nullableJson)
  declare package: ToolPackage | null

  @column()
  declare command: string | null

  @column(json)
  declare args: string[]

  @column()
  declare url: string | null

  @column()
  declare openapiUrl: string | null

  /** For a tool of the catalog: the server's registry name and the version attached. */
  @column()
  declare registryName: string | null

  @column()
  declare registryVersion: string | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  /** The values saved for its variables, sealed (never serialized). */
  @hasMany(() => AgentConfigToolValue)
  declare values: HasMany<typeof AgentConfigToolValue>

  /** The catalog's tool, without the row's id and dates. */
  toTool(): AgentTool {
    const base = {
      slug: this.slug,
      name: this.name,
      source: this.source,
      instructions: this.instructions,
      env: this.env,
    }
    switch (this.kind) {
      case ToolKind.McpStdio:
        return {
          ...base,
          kind: ToolKind.McpStdio,
          package: this.package,
          command: this.command,
          args: this.args,
        }
      case ToolKind.McpHttp:
        return { ...base, kind: ToolKind.McpHttp, url: this.url, headers: this.headers }
      case ToolKind.Api:
        return {
          ...base,
          kind: ToolKind.Api,
          url: this.url ?? '',
          openapiUrl: this.openapiUrl,
          headers: this.headers,
        }
      case ToolKind.Cli:
        return { ...base, kind: ToolKind.Cli }
    }
  }

  /** The columns of a catalog tool: what its kind has no use for is emptied. */
  static columnsOf(tool: AgentTool) {
    return {
      slug: tool.slug,
      name: tool.name,
      kind: tool.kind,
      source: tool.source,
      instructions: tool.instructions,
      env: tool.env,
      headers: 'headers' in tool ? tool.headers : [],
      package: tool.kind === ToolKind.McpStdio ? tool.package : null,
      command: tool.kind === ToolKind.McpStdio ? tool.command : null,
      args: tool.kind === ToolKind.McpStdio ? tool.args : [],
      url: 'url' in tool ? tool.url : null,
      openapiUrl: tool.kind === ToolKind.Api ? tool.openapiUrl : null,
    }
  }
}
