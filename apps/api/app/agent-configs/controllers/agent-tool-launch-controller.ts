import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { isMcpTool, parseTools } from '@coreloom-uml/catalog'
import { AGENT_TOOL_VALUES_LOCAL_HOSTS } from '#app/agent-configs/constants/agent-tools'
import AgentConfigGeneration from '#app/agent-configs/models/agent-config-generation'
import {
  AGENT_SECRETS_UNAVAILABLE,
  agentSecretsAvailable,
  openToolValues,
} from '#app/agent-configs/services/agent-tool-secrets'
import { toolsOf } from '#app/agent-configs/services/agent-tools'
import {
  AGENT_CONFIG_NOT_FOUND,
  AGENT_GENERATION_NOT_FOUND,
  findOwnedAgentConfig,
} from '#app/agent-configs/services/owned-agent-config'
import { AGENT_TOOLS_NOT_FOUND, agentToolsEnabled } from '#app/agent-configs/services/tools-flag'
import type { AgentToolLaunchOutput } from '#app/agent-configs/validators/agent-configs-output'
import { ApiTokenAbility } from '#app/api-tokens/constants/api-token'
import { findOwnedProject } from '#app/projects/services/owned-project'

const SECRETS_ABILITY_NEEDED = {
  error: { message: `This API token does not have the "${ApiTokenAbility.Secrets}" ability.` },
} as const
const PLAIN_HTTP_REFUSED = {
  error: { message: 'Tool values are only read over HTTPS.' },
} as const
const LAUNCH_TOOL_NOT_FOUND = {
  error: { message: 'This generation starts no server with this slug' },
} as const
const TOOL_DETACHED = {
  error: { message: 'This tool is no longer attached: pull the conventions again' },
} as const
const PROJECT_LEFT = {
  error: { message: 'This project no longer follows these conventions' },
} as const

/**
 * Whether the request reached us over TLS: directly, through the proxy in front of the API (its
 * `X-Forwarded-Proto`), or from the developer's own machine or a container on it.
 */
export function overTls(protocol: string, forwardedProto: string | undefined, host: string) {
  const hostname = host.replace(/:\d+$/, '')
  return (
    protocol === 'https' ||
    forwardedProto?.split(',')[0]?.trim() === 'https' ||
    (AGENT_TOOL_VALUES_LOCAL_HOSTS as readonly string[]).includes(hostname)
  )
}

/**
 * What `coreloom-uml mcp run <slug>` reads each time it starts a server: the server as the
 * generation the repository pulled froze it (so a server never runs differently from what `pull`
 * showed), and the values its variables take now, as long
 * as the project it was made for still follows these conventions. API tokens only, with the `secrets` ability
 * (given alone, see `SECRETS_ALONE`), over TLS, behind `agent-tools`. A value is answered here
 * and nowhere else; each read is logged with the variables' names, never a value.
 */
export default class AgentToolLaunchController {
  async show({ params, request, auth, response }: HttpContext) {
    const user = auth.use('api').getUserOrFail()
    if (!(await agentToolsEnabled(user))) return response.notFound(AGENT_TOOLS_NOT_FOUND)
    if (!user.currentAccessToken.allows(ApiTokenAbility.Secrets)) {
      return response.forbidden(SECRETS_ABILITY_NEEDED)
    }
    if (!overTls(request.protocol(), request.header('x-forwarded-proto'), request.host() ?? '')) {
      return response.forbidden(PLAIN_HTTP_REFUSED)
    }

    const config = await findOwnedAgentConfig(params.id, user)
    if (!config) return response.notFound(AGENT_CONFIG_NOT_FOUND)
    const generation = await AgentConfigGeneration.query()
      .where('agentConfigId', config.id)
      .where('id', params.generationId)
      .first()
    if (!generation) return response.notFound(AGENT_GENERATION_NOT_FOUND)
    // The values are the conventions': a project that left them reads none any more.
    if (generation.projectId !== null) {
      const project = await findOwnedProject(generation.projectId, user)
      if (project?.agentConfigId !== config.id) return response.notFound(PROJECT_LEFT)
    }

    const frozen = parseTools(generation.inputs.tools ?? []).find(
      (tool) => tool.slug === params.slug && isMcpTool(tool),
    )
    if (!frozen) return response.notFound(LAUNCH_TOOL_NOT_FOUND)
    // The values belong to the tool attached now: once detached, its values are gone with it.
    const current = await toolsOf(config).where('slug', frozen.slug).first()
    if (!current) return response.notFound(TOOL_DETACHED)
    if (!agentSecretsAvailable()) return response.serviceUnavailable(AGENT_SECRETS_UNAVAILABLE)

    const names = frozen.env.map((variable) => variable.name)
    const values = await openToolValues(current, user, names)
    const missing = frozen.env
      .filter((variable) => variable.required && values[variable.name] === undefined)
      .map((variable) => variable.name)

    logger.info(
      {
        userId: user.id,
        configId: config.id,
        generationId: generation.id,
        tool: frozen.slug,
        variables: Object.keys(values),
        missing,
      },
      'agent tool values read',
    )
    const output: AgentToolLaunchOutput = { tool: frozen, values, missing }
    return response.ok(output)
  }
}
