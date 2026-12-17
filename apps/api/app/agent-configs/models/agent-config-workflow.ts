import { BaseModel, column } from '@adonisjs/lucid/orm'
import { normalizeGraph, type Workflow, type WorkflowGraph } from '@coreloom-uml/catalog'
import type { DateTime } from 'luxon'

/** A workflow of a configuration, finished or still a draft: only a finished one is rendered. */
export default class AgentConfigWorkflow extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare agentConfigId: number

  /** Unique within its configuration. */
  @column()
  declare slug: string

  @column()
  declare name: string

  /** When to use it. */
  @column()
  declare description: string

  @column({ prepare: (value: unknown) => JSON.stringify(value), consume: normalizeGraph })
  declare graph: WorkflowGraph

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  /** The catalog's workflow, without the row's id and dates. */
  toWorkflow(): Workflow {
    return {
      slug: this.slug,
      name: this.name,
      description: this.description,
      graph: this.graph,
    }
  }
}
