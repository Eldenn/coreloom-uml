import {
  type AgentTool,
  agentToolSchema,
  PackageRegistry,
  TOOL_INSTRUCTIONS_MAX_LENGTH,
  TOOL_LIST_MAX,
  TOOL_NAME_MAX_LENGTH,
  TOOL_SLUG,
  TOOL_SLUG_MAX_LENGTH,
  type ToolEnv,
  type ToolHeader,
  ToolKind,
  type ToolPackage,
  ToolSource,
} from '@coreloom-uml/catalog'
import { z } from 'zod'
import { RegistryStatus, TOOL_DESCRIPTION_MAX_LENGTH } from '#app/tools/constants/tool'

/*
 * What the official MCP registry answers (`GET /v0.1/servers`, `server.json` of the 2025-09-29
 * to 2025-12-11 schemas) and the tool each version becomes. Pure: no network, no database, so
 * tests run it on fixtures. Everything read here is a stranger's text: it only becomes a tool
 * through the catalog's `agentToolSchema`, and the admin reviews it before anyone attaches it.
 */

const OFFICIAL_META = 'io.modelcontextprotocol.registry/official'

const text = z.string().max(10_000)

const variableSchema = z.looseObject({
  description: text.optional(),
  isRequired: z.boolean().optional(),
  isSecret: z.boolean().optional(),
})

const environmentVariableSchema = variableSchema.extend({ name: z.string().max(200) })

const argumentSchema = z.looseObject({
  type: z.string().max(50),
  name: z.string().max(200).optional(),
  value: text.optional(),
  isRequired: z.boolean().optional(),
})

const packageSchema = z.looseObject({
  registryType: z.string().max(50),
  registryBaseUrl: z.string().max(2000).optional(),
  identifier: z.string().max(500),
  version: z.string().max(200).optional(),
  transport: z.looseObject({ type: z.string().max(50) }).optional(),
  runtimeArguments: z.array(argumentSchema).max(100).optional(),
  packageArguments: z.array(argumentSchema).max(100).optional(),
  environmentVariables: z.array(environmentVariableSchema).max(100).optional(),
})

const headerSchema = variableSchema.extend({
  name: z.string().max(200),
  value: text.optional(),
  variables: z.record(z.string().max(200), variableSchema).optional(),
})

const remoteSchema = z.looseObject({
  type: z.string().max(50),
  url: z.string().max(2000),
  headers: z.array(headerSchema).max(100).optional(),
})

export const registryEntrySchema = z.looseObject({
  server: z.looseObject({
    name: z.string().min(1).max(200),
    title: text.optional(),
    description: text.optional(),
    version: z.string().min(1).max(100),
    websiteUrl: z.string().max(2000).optional(),
    repository: z.looseObject({ url: z.string().max(2000).optional() }).optional(),
    packages: z.array(z.unknown()).max(100).optional(),
    remotes: z.array(z.unknown()).max(100).optional(),
  }),
  _meta: z.looseObject({
    [OFFICIAL_META]: z.looseObject({
      status: z.string().max(50),
      updatedAt: z.string().max(100),
      isLatest: z.boolean(),
    }),
  }),
})

export const registryPageSchema = z.looseObject({
  servers: z.array(z.unknown()),
  metadata: z.looseObject({ nextCursor: z.string().max(1000).optional() }).optional(),
})

/** One version of one server, as the catalog keeps it. */
export type RegistryEntry = {
  registryName: string
  version: string
  title: string | null
  description: string | null
  websiteUrl: string | null
  repositoryUrl: string | null
  registryStatus: RegistryStatus
  isLatest: boolean
  updatedAt: Date
  /** The tool it becomes, or why it cannot become one. */
  converted: { tool: AgentTool } | { problem: string }
}

/** The entry, or null when it does not read as one (left out of the read, counted). */
export function readRegistryEntry(raw: unknown): RegistryEntry | null {
  const parsed = registryEntrySchema.safeParse(raw)
  if (!parsed.success) return null
  const { server, _meta } = parsed.data
  const official = _meta[OFFICIAL_META]
  const updatedAt = new Date(official.updatedAt)
  if (Number.isNaN(updatedAt.getTime())) return null
  return {
    registryName: server.name,
    version: server.version,
    title: oneLine(server.title, 200),
    description: oneLine(server.description, TOOL_DESCRIPTION_MAX_LENGTH),
    websiteUrl: httpsUrl(server.websiteUrl),
    repositoryUrl: httpsUrl(server.repository?.url),
    registryStatus: registryStatus(official.status),
    isLatest: official.isLatest,
    updatedAt,
    converted: toAgentTool(server),
  }
}

function registryStatus(status: string): RegistryStatus {
  return Object.values(RegistryStatus).includes(status as RegistryStatus)
    ? (status as RegistryStatus)
    : // A status this code does not know yet keeps the server from being attached.
      RegistryStatus.Deprecated
}

/** Whitespace folded to single spaces, cut to `max` characters; null when empty. */
export function oneLine(value: string | undefined | null, max: number): string | null {
  if (!value) return null
  const folded = value.replace(/\s+/g, ' ').trim()
  if (folded === '') return null
  return folded.length <= max ? folded : `${folded.slice(0, max - 1).trimEnd()}…`
}

function httpsUrl(value: string | undefined): string | null {
  if (!value || !URL.canParse(value)) return null
  return new URL(value).protocol === 'https:' ? value : null
}

/** Words that say nothing about which server it is. */
const FILLER_WORDS = ['mcp', 'server']

/**
 * A slug for the settings files, from the last part of the registry's name: lowercase words
 * joined by hyphens, without `mcp` or `server` at either end (`server-fetch` → `fetch`). When
 * nothing else is left (`com.notion/mcp`), the namespace names it: its GitHub owner for
 * `io.github.<owner>`, else its last label (`notion`).
 */
export function slugOf(registryName: string): string {
  const [namespace, ...rest] = registryName.split('/')
  const words = (text: string) =>
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
  const trimmed = words(rest.at(-1) ?? '')
  while (trimmed.length > 0 && FILLER_WORDS.includes(trimmed[0])) trimmed.shift()
  while (trimmed.length > 0 && FILLER_WORDS.includes(trimmed.at(-1) ?? '')) trimmed.pop()
  if (trimmed.length === 0) {
    const labels = namespace.split('.')
    const owner = labels[0] === 'io' && labels[1] === 'github' ? labels[2] : labels.at(-1)
    trimmed.push(...words(owner ?? ''))
  }
  const slug = trimmed.join('-').slice(0, TOOL_SLUG_MAX_LENGTH).replace(/-+$/, '')
  return TOOL_SLUG.test(slug) ? slug : 'tool'
}

/** A variable's name as the server reads it: `api_key` → `API_KEY`. */
export function envNameOf(name: string): string {
  const upper = name
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
  return /^[0-9]/.test(upper) ? `_${upper}` : upper
}

type Server = z.infer<typeof registryEntrySchema>['server']
type Converted = { tool: AgentTool } | { problem: string }

/** The package registries the coding tools start without anything else, by their usual address. */
const DEFAULT_BASE_URLS: Readonly<Record<string, readonly string[]>> = {
  [PackageRegistry.Npm]: ['https://registry.npmjs.org'],
  [PackageRegistry.Pypi]: ['https://pypi.org'],
}

/**
 * The tool a version of a server becomes. A remote server reached over streamable HTTP comes
 * first (nothing runs on the developer's machine), then a package started over standard input
 * and output, from npm, PyPI or an OCI image, in the registry's order; the first that makes a
 * tool the catalog accepts wins. Otherwise the problem of the first one tried.
 */
export function toAgentTool(server: Server): Converted {
  const base = {
    slug: slugOf(server.name),
    name: oneLine(server.title, TOOL_NAME_MAX_LENGTH) ?? oneLine(server.name, TOOL_NAME_MAX_LENGTH),
    source: ToolSource.Registry,
    instructions: oneLine(server.description, TOOL_INSTRUCTIONS_MAX_LENGTH),
  }
  const attempts: Array<() => Converted> = [
    ...(server.remotes ?? []).map((remote) => () => fromRemote(base, remote)),
    ...(server.packages ?? []).map((pkg) => () => fromPackage(base, pkg, server.version)),
  ]
  if (attempts.length === 0) return { problem: 'No package or remote server' }
  let first: string | null = null
  for (const attempt of attempts) {
    const converted = attempt()
    if ('tool' in converted) return converted
    first ??= converted.problem
  }
  return { problem: first ?? 'No package or remote server' }
}

type Base = {
  slug: string
  name: string | null
  source: typeof ToolSource.Registry
  instructions: string | null
}

function fromRemote(base: Base, raw: unknown): Converted {
  const parsed = remoteSchema.safeParse(raw)
  if (!parsed.success) return { problem: 'A remote server that does not read' }
  const remote = parsed.data
  if (remote.type !== 'streamable-http') {
    return { problem: `A remote server over ${oneLine(remote.type, 50)}, not streamable HTTP` }
  }
  if (remote.url.includes('{')) return { problem: 'A remote server whose URL takes variables' }

  const env: ToolEnv[] = []
  const headers: ToolHeader[] = []
  for (const header of remote.headers ?? []) {
    const built = headerOf(header)
    if ('problem' in built) return built
    headers.push(built.header)
    if (!env.some((variable) => variable.name === built.env.name)) env.push(built.env)
  }
  return checked({ ...base, kind: ToolKind.McpHttp, url: remote.url, env, headers })
}

/**
 * A header becomes a variable: `Bearer {api_key}` reads `API_KEY` after the prefix `Bearer `; a
 * header without a value reads a variable named after it (`X-Api-Key` → `X_API_KEY`), after
 * `Bearer ` when it is `Authorization` and its description starts with that word.
 */
function headerOf(
  header: z.infer<typeof headerSchema>,
): { header: ToolHeader; env: ToolEnv } | { problem: string } {
  const describe = (text: string | undefined) => oneLine(text, TOOL_INSTRUCTIONS_MAX_LENGTH)
  if (header.value === undefined) {
    const bearer =
      header.name.toLowerCase() === 'authorization' && /^bearer\b/i.test(header.description ?? '')
    const name = envNameOf(header.name)
    return {
      header: { name: header.name, env: name, prefix: bearer ? 'Bearer ' : '' },
      env: { name, description: describe(header.description), required: !!header.isRequired },
    }
  }
  const template = /^([A-Za-z0-9 ._-]*)\{([A-Za-z0-9_.-]+)\}$/.exec(header.value)
  if (!template) return { problem: `A header whose value is not a variable: ${header.name}` }
  const [, prefix, variable] = template
  const described = header.variables?.[variable]
  const name = envNameOf(variable)
  return {
    header: { name: header.name, env: name, prefix },
    env: {
      name,
      description: describe(described?.description ?? header.description),
      required: !!(described?.isRequired ?? header.isRequired),
    },
  }
}

function fromPackage(base: Base, raw: unknown, serverVersion: string): Converted {
  const parsed = packageSchema.safeParse(raw)
  if (!parsed.success) return { problem: 'A package that does not read' }
  const pkg = parsed.data
  const registryType = pkg.registryType as PackageRegistry
  if (!Object.values(PackageRegistry).includes(registryType)) {
    return { problem: `A package from ${oneLine(pkg.registryType, 50)}, not npm, PyPI or OCI` }
  }
  if ((pkg.transport?.type ?? 'stdio') !== 'stdio') {
    return { problem: 'A package that does not talk over standard input and output' }
  }
  const defaults = DEFAULT_BASE_URLS[registryType]
  if (
    defaults &&
    pkg.registryBaseUrl &&
    !defaults.includes(pkg.registryBaseUrl.replace(/\/$/, ''))
  ) {
    return { problem: `A package from another registry: ${oneLine(pkg.registryBaseUrl, 200)}` }
  }
  if ((pkg.runtimeArguments ?? []).length > 0) {
    return { problem: 'A package started with runtime arguments' }
  }

  const args: string[] = []
  for (const argument of pkg.packageArguments ?? []) {
    const fixed = argument.value !== undefined && !argument.value.includes('{')
    if (!fixed) {
      if (argument.isRequired) return { problem: 'A package argument the developer must type' }
      continue
    }
    if (argument.type === 'named') {
      if (!argument.name) return { problem: 'A named argument without a name' }
      args.push(argument.name, argument.value as string)
    } else {
      args.push(argument.value as string)
    }
  }
  if (args.length > TOOL_LIST_MAX) return { problem: 'Too many package arguments' }

  const env: ToolEnv[] = []
  for (const variable of pkg.environmentVariables ?? []) {
    if (env.some((kept) => kept.name === variable.name)) continue
    env.push({
      name: variable.name,
      description: oneLine(variable.description, TOOL_INSTRUCTIONS_MAX_LENGTH),
      required: !!variable.isRequired,
    })
  }

  const reference =
    registryType === PackageRegistry.Oci
      ? splitImage(pkg.identifier)
      : { image: pkg.identifier, tag: null }
  const version = reference.tag ?? pkg.version ?? serverVersion
  const pinned: ToolPackage = { registryType, identifier: reference.image, version }
  return checked({
    ...base,
    kind: ToolKind.McpStdio,
    package: pinned,
    command: null,
    args,
    env,
  })
}

/** An OCI reference such as `ghcr.io/acme/server:1.2.0` split into the image and its tag. */
function splitImage(reference: string): { image: string; tag: string | null } {
  const slash = reference.lastIndexOf('/')
  const colon = reference.lastIndexOf(':')
  // A colon before the last slash is a registry's port (`host:5000/image`), not a tag.
  if (colon <= slash) return { image: reference, tag: null }
  return { image: reference.slice(0, colon), tag: reference.slice(colon + 1) }
}

function checked(candidate: Record<string, unknown>): Converted {
  if (candidate.name === null) return { problem: 'No name' }
  if (Array.isArray(candidate.env) && candidate.env.length > TOOL_LIST_MAX) {
    return { problem: 'Too many variables' }
  }
  const parsed = agentToolSchema.safeParse(candidate)
  if (parsed.success) return { tool: parsed.data }
  const issue = parsed.error.issues[0]
  const where = issue.path.length ? `${issue.path.join('.')}: ` : ''
  return {
    problem: oneLine(`Not a tool the catalog accepts (${where}${issue.message})`, 300) ?? '',
  }
}
