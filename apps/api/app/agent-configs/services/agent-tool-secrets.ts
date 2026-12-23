import encryption from '@adonisjs/core/services/encryption'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  AGENT_TOOL_SECRET_PURPOSE,
  AGENT_TOOL_VALUE_HINT_LENGTH,
} from '#app/agent-configs/constants/agent-tools'
import type AgentConfigTool from '#app/agent-configs/models/agent-config-tool'
import AgentConfigToolValue from '#app/agent-configs/models/agent-config-tool-value'
import { agentSecretsKeysList } from '#config/encryption'
import env from '#start/env'

/** The account the tool belongs to. */
type Owner = { id: number }

/** Answered (503) when no value can be sealed or opened on this instance. */
export const AGENT_SECRETS_UNAVAILABLE = {
  error: { message: 'Tool values are not configured on this instance.' },
} as const

/**
 * Why no value can be sealed or opened here, or `null`: production has no fallback key, so it
 * needs `AGENT_SECRETS_ENCRYPTION_KEYS`. Pure, so it is tested without a production process.
 */
export function agentSecretsProblem(nodeEnv: string, keys: readonly string[]): string | null {
  return nodeEnv === 'production' && keys.length === 0
    ? 'AGENT_SECRETS_ENCRYPTION_KEYS is required in production to seal or open a value'
    : null
}

/** Whether this instance can seal and open values; the routes answer 503 otherwise. */
export function agentSecretsAvailable(): boolean {
  return agentSecretsProblem(env.get('NODE_ENV'), agentSecretsKeysList) === null
}

/** The encrypter itself, for the other secrets of the owner's agents (`github-user-token.ts`). */
export function agentSecrets() {
  const problem = agentSecretsProblem(env.get('NODE_ENV'), agentSecretsKeysList)
  if (problem) throw new Error(problem)
  return encryption.use('agentSecrets')
}

/**
 * What a value is bound to: its tool, its variable and its owner. A ciphertext copied to another
 * row, variable, tool or account never decrypts there.
 */
export function valuePurpose(toolId: number, name: string, owner: Owner): string {
  return `${AGENT_TOOL_SECRET_PURPOSE}:${owner.id}:${toolId}:${name}`
}

/*
 * This module is the only code that seals or opens a tool's value. A value is never returned to
 * the web, logged, traced, put in an error, a job, Redis or a generation: only `openToolValues`
 * reads one, for the CLI's `coreloom-uml mcp run` route.
 */

/** Stores (or replaces) the value of one variable of the tool. */
export async function saveToolValue(
  tool: AgentConfigTool,
  owner: Owner,
  name: string,
  value: string,
  client?: TransactionClientContract,
): Promise<AgentConfigToolValue> {
  return AgentConfigToolValue.updateOrCreate(
    { agentConfigToolId: tool.id, name },
    {
      sealedValue: agentSecrets().encrypt(value, {
        purpose: valuePurpose(tool.id, name, owner),
      }),
      valueHint: value.slice(-AGENT_TOOL_VALUE_HINT_LENGTH),
    },
    { client },
  )
}

/** Deletes the value of one variable; true when there was one. */
export async function deleteToolValue(
  tool: AgentConfigTool,
  name: string,
  client?: TransactionClientContract,
): Promise<boolean> {
  const deleted = await AgentConfigToolValue.query({ client })
    .where('agentConfigToolId', tool.id)
    .where('name', name)
    .delete()
  return Number(deleted[0] ?? 0) > 0
}

/** Deletes the values of the variables the tool no longer lists. */
export async function pruneToolValues(
  tool: AgentConfigTool,
  client?: TransactionClientContract,
): Promise<void> {
  const names = tool.env.map((variable) => variable.name)
  const query = AgentConfigToolValue.query({ client }).where('agentConfigToolId', tool.id)
  await (names.length > 0 ? query.whereNotIn('name', names) : query).delete()
}

/**
 * The values of the variables `names`, by name, for the CLI to hand to the server it starts. A
 * value that does not open (another key, a ciphertext moved) is left out, like one never saved.
 */
export async function openToolValues(
  tool: AgentConfigTool,
  owner: Owner,
  names: readonly string[],
): Promise<Record<string, string>> {
  if (names.length === 0) return {}
  const rows = await AgentConfigToolValue.query()
    .where('agentConfigToolId', tool.id)
    .whereIn('name', [...names])
  const secrets = agentSecrets()
  const values: Record<string, string> = {}
  for (const row of rows) {
    const value = secrets.decrypt<string>(row.sealedValue, valuePurpose(tool.id, row.name, owner))
    if (typeof value === 'string') values[row.name] = value
  }
  return values
}
