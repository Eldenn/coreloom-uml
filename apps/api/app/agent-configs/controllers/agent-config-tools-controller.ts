import type { HttpContext } from '@adonisjs/core/http'
import { serializeAgentTool } from '#app/agent-configs/serializers/agent-config-serializer'
import {
  AGENT_SECRETS_UNAVAILABLE,
  agentSecretsAvailable,
  deleteToolValue,
  saveToolValue,
} from '#app/agent-configs/services/agent-tool-secrets'
import {
  createTool,
  removeTool,
  type ToolOutcome,
  toolsOf,
  updateTool,
} from '#app/agent-configs/services/agent-tools'
import {
  AGENT_CONFIG_NOT_FOUND,
  AGENT_TOOL_NOT_FOUND,
  AGENT_TOOL_SLUG_TAKEN,
  agentConfigImpacts,
  findOwnedAgentConfig,
} from '#app/agent-configs/services/owned-agent-config'
import { AGENT_TOOLS_NOT_FOUND, agentToolsEnabled } from '#app/agent-configs/services/tools-flag'
import {
  agentToolValueInput,
  createAgentToolFromBuiltinInput,
  createAgentToolFromCatalogInput,
  createAgentToolInput,
  updateAgentToolInput,
} from '#app/agent-configs/validators/agent-configs-input'
import type { AgentToolValueOutput } from '#app/agent-configs/validators/agent-configs-output'

const AGENT_TOOL_VARIABLE_NOT_FOUND = {
  error: { message: 'This tool has no such variable' },
} as const
const AGENT_TOOL_VALUE_NOT_FOUND = { error: { message: 'No value saved' } } as const

/**
 * Tools of a configuration: a built-in one (Coreloom UML's MCP server, the GitHub CLI), one of the
 * catalog (an approved version of a server of the official MCP registry) or one the owner types,
 * and the values of their variables, which the owner saves here and only the CLI reads back
 * (`AgentToolLaunchController`).
 */
export default class AgentConfigToolsController {
  async store({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentToolsEnabled(user))) return response.notFound(AGENT_TOOLS_NOT_FOUND)

    const body = request.body()
    const input =
      'builtin' in body
        ? await request.validateUsing(createAgentToolFromBuiltinInput)
        : 'catalogTool' in body
          ? await request.validateUsing(createAgentToolFromCatalogInput)
          : (await request.validateUsing(createAgentToolInput)).tool

    const result = await createTool(params.id, user, input)
    if ('notFound' in result) return response.notFound(result.notFound)
    if ('refused' in result) return response.unprocessableEntity(result.refused)
    if ('conflict' in result) return response.conflict(AGENT_TOOL_SLUG_TAKEN)
    return response.created(await answer(result))
  }

  /** Omitted fields keep their value; the kind and the source never change. */
  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentToolsEnabled(user))) return response.notFound(AGENT_TOOLS_NOT_FOUND)

    const { tool: input } = await request.validateUsing(updateAgentToolInput)

    const result = await updateTool(params.id, Number(params.toolId), user, input)
    if ('notFound' in result) return response.notFound(result.notFound)
    if ('refused' in result) return response.unprocessableEntity(result.refused)
    if ('conflict' in result) return response.conflict(AGENT_TOOL_SLUG_TAKEN)
    return response.ok(await answer(result))
  }

  async destroy({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentToolsEnabled(user))) return response.notFound(AGENT_TOOLS_NOT_FOUND)

    const notFound = await removeTool(params.id, Number(params.toolId), user)
    if (notFound) return response.notFound(notFound)
    return response.noContent()
  }

  /**
   * Saves the value of one variable the tool lists (session only). Answers its hint, never the
   * value; the revision does not move, since no file holds a value.
   */
  async saveValue({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentToolsEnabled(user))) return response.notFound(AGENT_TOOLS_NOT_FOUND)
    const { value } = await request.validateUsing(agentToolValueInput)
    if (!agentSecretsAvailable()) return response.serviceUnavailable(AGENT_SECRETS_UNAVAILABLE)

    const found = await findVariable(params, user)
    if ('notFound' in found) return response.notFound(found.notFound)

    const saved = await saveToolValue(found.tool, user, found.name, value)
    const output: AgentToolValueOutput = {
      name: saved.name,
      hint: saved.valueHint,
      updatedAt: saved.updatedAt.toISO() ?? '',
    }
    return response.ok({ value: output })
  }

  async destroyValue({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await agentToolsEnabled(user))) return response.notFound(AGENT_TOOLS_NOT_FOUND)

    const found = await findVariable(params, user)
    if ('notFound' in found) return response.notFound(found.notFound)

    if (!(await deleteToolValue(found.tool, found.name))) {
      return response.notFound(AGENT_TOOL_VALUE_NOT_FOUND)
    }
    return response.noContent()
  }
}

async function answer(result: Extract<ToolOutcome, { tool: unknown }>) {
  await result.tool.load('values', (query) =>
    query.select('id', 'agent_config_tool_id', 'name', 'value_hint', 'updated_at').orderBy('name'),
  )
  return {
    tool: serializeAgentTool(result.tool),
    impacts: await agentConfigImpacts(result.config),
  }
}

/** The caller's tool and one of the variables it lists, by the route's params. */
async function findVariable(
  params: Record<string, string>,
  user: Parameters<typeof findOwnedAgentConfig>[1],
) {
  const config = await findOwnedAgentConfig(Number(params.id), user)
  if (!config) return { notFound: AGENT_CONFIG_NOT_FOUND }
  const tool = await toolsOf(config).where('id', Number(params.toolId)).first()
  if (!tool) return { notFound: AGENT_TOOL_NOT_FOUND }
  const name = params.name
  if (!tool.env.some((variable) => variable.name === name)) {
    return { notFound: AGENT_TOOL_VARIABLE_NOT_FOUND }
  }
  return { tool, name }
}
