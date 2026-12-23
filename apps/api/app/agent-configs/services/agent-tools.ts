import { isDeepStrictEqual } from 'node:util'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  type AgentTool,
  agentToolSchema,
  BUILTIN_TOOLS,
  GITHUB_CLI_TOOL,
  TOOLS_MAX,
  ToolKind,
  ToolSource,
} from '@coreloom-uml/catalog'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type AgentConfig from '#app/agent-configs/models/agent-config'
import AgentConfigRole from '#app/agent-configs/models/agent-config-role'
import AgentConfigTool from '#app/agent-configs/models/agent-config-tool'
import { pruneToolValues } from '#app/agent-configs/services/agent-tool-secrets'
import {
  AGENT_CONFIG_NOT_FOUND,
  AGENT_TOOL_NOT_FOUND,
  bumpRevision,
  findOwnedAgentConfig,
} from '#app/agent-configs/services/owned-agent-config'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import { PgErrorCode } from '#app/shared/database/pg-error'
import { publicApiUrl } from '#app/shared/http/public-api-url'
import { attachableTool } from '#app/tools/services/tools-catalog'
import type User from '#app/users/models/user'

/*
 * The writes of the tool routes: each runs in one transaction with the configuration locked (a
 * savepoint of `client` when given), checks the whole tool with the catalog's `agentToolSchema`,
 * and bumps the revision when something changed. The values of a tool's variables are not part of
 * its source (no file holds them): they live in `agent-tool-secrets.ts` and bump nothing.
 */

type Refusal = { error: { message: string; problems?: string[] } }
type NotFound = typeof AGENT_CONFIG_NOT_FOUND | typeof AGENT_TOOL_NOT_FOUND
export type ToolOutcome =
  | { notFound: NotFound }
  | { refused: Refusal }
  /** The slug is another tool's of the same configuration. */
  | { conflict: true }
  | { config: AgentConfig; tool: AgentConfigTool }

/**
 * A tool the owner types: every field of its kind but `source`, which is always `custom` (the
 * official registry's tools come from the approved catalog, the built-in ones by their slug).
 */
export type CustomToolFields = { kind: string } & Record<string, unknown>

/** What a change may carry: any field of the tool's kind; never its kind or its source. */
export type ToolChanges = Record<string, unknown>

export const TOO_MANY_TOOLS = {
  error: { message: `A configuration holds at most ${TOOLS_MAX} tools.` },
} as const

export const BUILTIN_TOOL_FIXED = {
  error: { message: 'A built-in tool only takes new instructions.' },
} as const

export const CATALOG_TOOL_FIXED = {
  error: { message: 'A tool of the catalog only takes new instructions.' },
} as const

export const NOT_IN_CATALOG = {
  error: { message: 'Not a tool of the catalog that can be attached.' },
} as const

/** A tool of the catalog, by its id, under another slug when `slug` is given. */
export type CatalogToolChoice = { catalogTool: number; slug?: string }

function isCatalogChoice(from: CatalogToolChoice | CustomToolFields): from is CatalogToolChoice {
  return 'catalogTool' in from && typeof from.catalogTool === 'number'
}

export function unknownBuiltin(slug: string): Refusal {
  return { error: { message: `Unknown built-in tool: ${slug}` } }
}

export const GITHUB_CLI_OFF = {
  error: { message: 'GitHub CLI cannot be attached: the feature "agent-github" is off.' },
} as const

export const GITHUB_CLI_NEEDS_API_URL = {
  error: { message: 'GitHub CLI cannot be attached: this instance does not set API_URL.' },
} as const

/**
 * Why the user cannot attach the GitHub CLI: it signs in through this instance, whose address its
 * container needs. Only attaching is refused: a configuration that holds it already keeps it and
 * still generates.
 */
async function githubCliRefusal(user: User): Promise<Refusal | null> {
  if (!(await isFeatureEnabled(FeatureFlagKey.AgentGithub, user))) return GITHUB_CLI_OFF
  return publicApiUrl() ? null : GITHUB_CLI_NEEDS_API_URL
}

/** The fields every tool has, then those of each kind. */
const COMMON_FIELDS = ['slug', 'name', 'instructions', 'env'] as const
const KIND_FIELDS: Readonly<Record<ToolKind, readonly string[]>> = {
  [ToolKind.McpStdio]: ['package', 'command', 'args'],
  [ToolKind.McpHttp]: ['url', 'headers'],
  [ToolKind.Api]: ['url', 'openapiUrl', 'headers'],
  [ToolKind.Cli]: [],
}
/** What a field left out of a new tool is. */
const FIELD_DEFAULTS: Readonly<Record<string, unknown>> = {
  instructions: null,
  env: [],
  headers: [],
  package: null,
  command: null,
  args: [],
  url: null,
  openapiUrl: null,
}

/**
 * The tool `fields` describe over `base` (the defaults for a new tool), keeping the fields of
 * `kind` only; a field of another kind is refused rather than dropped without a word.
 */
export function toolCandidate(
  kind: ToolKind,
  source: ToolSource,
  fields: Record<string, unknown>,
  base: Record<string, unknown> = FIELD_DEFAULTS,
): { candidate: unknown } | { refused: Refusal } {
  const allowed = new Set<string>([...COMMON_FIELDS, ...KIND_FIELDS[kind]])
  const foreign = Object.keys(fields).filter(
    (key) => key !== 'kind' && fields[key] !== undefined && !allowed.has(key),
  )
  if (foreign.length > 0) {
    const problems = foreign.map((key) => `${key}: not a field of a ${kind} tool`)
    return { refused: { error: { message: 'Invalid tool', problems } } }
  }
  const candidate: Record<string, unknown> = { kind, source }
  for (const key of allowed) {
    candidate[key] = fields[key] !== undefined ? fields[key] : base[key]
  }
  // A header sent without a prefix has none (the input cannot carry an empty string).
  if (Array.isArray(candidate.headers)) {
    candidate.headers = candidate.headers.map((header) =>
      header && typeof header === 'object' && !('prefix' in header)
        ? { ...header, prefix: '' }
        : header,
    )
  }
  return { candidate }
}

/** The tool as the catalog keeps it, or the refusal listing why. */
export function checkTool(tool: unknown): { tool: AgentTool } | { refused: Refusal } {
  const parsed = agentToolSchema.safeParse(tool)
  if (parsed.success) return { tool: parsed.data }
  const problems = parsed.error.issues.map((issue) =>
    issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
  )
  return { refused: { error: { message: 'Invalid tool', problems } } }
}

export function toolsOf(config: AgentConfig, client?: TransactionClientContract) {
  return AgentConfigTool.query({ client }).where('agentConfigId', config.id).orderBy('id')
}

/**
 * Whether the configuration holds the GitHub CLI. Its kind counts too: the owner may give a tool
 * of their own the same slug.
 */
export async function holdsGithubCli(agentConfigId: number): Promise<boolean> {
  const tool = await AgentConfigTool.query()
    .where('agentConfigId', agentConfigId)
    .where('slug', GITHUB_CLI_TOOL.slug)
    .where('kind', ToolKind.Cli)
    .select('id')
    .first()
  return tool !== null
}

/** The unique index on (configuration, slug) backs the in-transaction check. */
function isSlugClash(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === PgErrorCode.UniqueViolation
}

/**
 * Keeps the roles that list a tool in step with it: renamed from `from` to `to`, or left out when
 * `to` is `null`. A role that listed only that tool then lists none, never all of them.
 */
async function retargetRoleTools(
  config: AgentConfig,
  from: string,
  to: string | null,
  client: TransactionClientContract,
) {
  const roles = await AgentConfigRole.query({ client })
    .where('agentConfigId', config.id)
    .whereNotNull('tools')
  for (const role of roles) {
    if (!role.tools?.includes(from)) continue
    role.tools = role.tools.flatMap((slug) => (slug !== from ? [slug] : to === null ? [] : [to]))
    await role.useTransaction(client).save()
  }
}

/** A slug clash raced past the in-transaction check is a conflict too. */
async function slugSafe(run: () => Promise<ToolOutcome>): Promise<ToolOutcome> {
  try {
    return await run()
  } catch (error) {
    if (isSlugClash(error)) return { conflict: true }
    throw error
  }
}

/**
 * Attaches a built-in tool, a tool of the catalog (its newest approved version, with the version
 * recorded) or one the owner typed (`POST …/tools`).
 */
export async function createTool(
  configId: number,
  user: User,
  from: { builtin: string } | CatalogToolChoice | CustomToolFields,
  client?: TransactionClientContract,
): Promise<ToolOutcome> {
  // Read before the transaction: it takes a connection of its own.
  const refusal =
    'builtin' in from && from.builtin === GITHUB_CLI_TOOL.slug ? await githubCliRefusal(user) : null
  return slugSafe(() =>
    (client ?? db).transaction(async (trx) => {
      const config = await findOwnedAgentConfig(configId, user, trx)
      if (!config) return { notFound: AGENT_CONFIG_NOT_FOUND }

      let candidate: unknown
      let registry: { registryName: string; registryVersion: string } | null = null
      if ('builtin' in from) {
        const builtin = BUILTIN_TOOLS.find((tool) => tool.slug === from.builtin)
        if (!builtin) return { refused: unknownBuiltin(String(from.builtin)) }
        if (refusal) return { refused: refusal }
        candidate = builtin
      } else if (isCatalogChoice(from)) {
        const found = await attachableTool(from.catalogTool, trx)
        if (!found) return { refused: NOT_IN_CATALOG }
        candidate = {
          ...found.version.definition,
          source: ToolSource.Registry,
          slug: from.slug ?? found.version.definition.slug,
        }
        registry = { registryName: found.tool.registryName, registryVersion: found.version.version }
      } else {
        const built = toolCandidate(from.kind as ToolKind, ToolSource.Custom, from)
        if ('refused' in built) return built
        candidate = built.candidate
      }
      const checked = checkTool(candidate)
      if ('refused' in checked) return checked

      const tools = await toolsOf(config, trx)
      if (tools.length >= TOOLS_MAX) return { refused: TOO_MANY_TOOLS }
      if (tools.some((item) => item.slug === checked.tool.slug)) return { conflict: true }

      const tool = await AgentConfigTool.create(
        { ...AgentConfigTool.columnsOf(checked.tool), ...registry, agentConfigId: config.id },
        { client: trx },
      )
      await bumpRevision(config, trx)
      return { config, tool }
    }),
  )
}

/**
 * Changes a tool (`PATCH …/tools/:toolId`): omitted fields keep their value, and the kind and the
 * source never change; the whole tool is checked again. A built-in tool and a tool of the catalog
 * only take new instructions (the admin approved the rest). The values of variables the tool no longer lists are deleted.
 */
export function updateTool(
  configId: number,
  toolId: number,
  user: User,
  changes: ToolChanges,
  client?: TransactionClientContract,
): Promise<ToolOutcome> {
  return slugSafe(() =>
    (client ?? db).transaction(async (trx) => {
      const config = await findOwnedAgentConfig(configId, user, trx)
      if (!config) return { notFound: AGENT_CONFIG_NOT_FOUND }
      const tools = await toolsOf(config, trx)
      const tool = tools.find((item) => item.id === toolId)
      if (!tool) return { notFound: AGENT_TOOL_NOT_FOUND }

      const stored = tool.toTool()
      if (
        stored.source !== ToolSource.Custom &&
        Object.entries(changes).some(
          ([key, value]) => value !== undefined && key !== 'instructions',
        )
      ) {
        return {
          refused: stored.source === ToolSource.Builtin ? BUILTIN_TOOL_FIXED : CATALOG_TOOL_FIXED,
        }
      }
      const built = toolCandidate(stored.kind, stored.source, changes, stored)
      if ('refused' in built) return built
      const checked = checkTool(built.candidate)
      if ('refused' in checked) return checked
      if (isDeepStrictEqual(checked.tool, stored)) return { config, tool }
      if (tools.some((item) => item.id !== tool.id && item.slug === checked.tool.slug)) {
        return { conflict: true }
      }

      await tool.useTransaction(trx).merge(AgentConfigTool.columnsOf(checked.tool)).save()
      await pruneToolValues(tool, trx)
      if (checked.tool.slug !== stored.slug) {
        await retargetRoleTools(config, stored.slug, checked.tool.slug, trx)
      }
      await bumpRevision(config, trx)
      return { config, tool }
    }),
  )
}

/** Detaches a tool (`DELETE …/tools/:toolId`), its values with it; null when done. */
export function removeTool(
  configId: number,
  toolId: number,
  user: User,
  client?: TransactionClientContract,
): Promise<NotFound | null> {
  return (client ?? db).transaction(async (trx) => {
    const config = await findOwnedAgentConfig(configId, user, trx)
    if (!config) return AGENT_CONFIG_NOT_FOUND
    const tool = await toolsOf(config, trx).where('id', toolId).first()
    if (!tool) return AGENT_TOOL_NOT_FOUND

    await tool.useTransaction(trx).delete()
    await retargetRoleTools(config, tool.slug, null, trx)
    await bumpRevision(config, trx)
    return null
  })
}
