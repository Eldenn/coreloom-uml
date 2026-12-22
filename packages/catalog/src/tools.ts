import { z } from 'zod'
import { CLI_COMMANDS, GITHUB_CLI_TOOL } from './cli-tools.ts'
import { MARKER_PREFIX } from './render/markdown.ts'

/**
 * A tool attached to an agent convention: an MCP server the coding tools start (`mcp-stdio`) or
 * connect to (`mcp-http`), an HTTP API the agent calls itself (`api`) or a command line tool it
 * runs (`cli`, from the built-in list only); only AGENTS.md describes the last two.
 *
 * No value ever goes into a rendered file. A tool names the environment variables it needs
 * (`env`) and the headers built from them (`headers`); an MCP server that needs any is declared in
 * each tool's settings as `coreloom-uml mcp run <slug>`, which fetches the values from the API
 * when the server starts, keeps them in memory and hands them to that server only (for a remote
 * server, it bridges standard input and output to HTTP and adds the headers). The other servers
 * are declared as they are.
 */
export const ToolKind = {
  McpStdio: 'mcp-stdio',
  McpHttp: 'mcp-http',
  Api: 'api',
  Cli: 'cli',
} as const

export type ToolKind = (typeof ToolKind)[keyof typeof ToolKind]

/**
 * Where a tool comes from: the official MCP registry (approved by an admin), Coreloom UML itself,
 * or typed by the owner (not verified).
 */
export const ToolSource = {
  Registry: 'registry',
  Builtin: 'builtin',
  Custom: 'custom',
} as const

export type ToolSource = (typeof ToolSource)[keyof typeof ToolSource]

/** The package registries of the official MCP registry's `server.json` that are rendered. */
export const PackageRegistry = {
  Npm: 'npm',
  Pypi: 'pypi',
  Oci: 'oci',
} as const

export type PackageRegistry = (typeof PackageRegistry)[keyof typeof PackageRegistry]

/** A variable the tool needs: a value stored encrypted in Coreloom UML, never in a file. */
export type ToolEnv = {
  /** As the server reads it, such as `GITHUB_TOKEN`. */
  name: string
  description: string | null
  required: boolean
}

/** A header sent to a remote server or an API: `prefix` then the value of `env`. */
export type ToolHeader = { name: string; env: string; prefix: string }

/** A package at an exact version: never `latest`, never a range. */
export type ToolPackage = { registryType: PackageRegistry; identifier: string; version: string }

type ToolBase = {
  /** The server's name in every settings file, and the argument of `coreloom-uml mcp run`. */
  slug: string
  name: string
  source: ToolSource
  /** When the agent should use it, one line. */
  instructions: string | null
  env: ToolEnv[]
}

export type AgentTool =
  | (ToolBase & {
      kind: typeof ToolKind.McpStdio
      /** A published package, or (custom tools only) a command. */
      package: ToolPackage | null
      command: string | null
      /** Fixed arguments, after the package or the command. */
      args: string[]
    })
  | (ToolBase & {
      kind: typeof ToolKind.McpHttp
      /** `null` only for the built-in server, whose address the CLI knows (`apiUrl`). */
      url: string | null
      headers: ToolHeader[]
    })
  | (ToolBase & {
      kind: typeof ToolKind.Api
      url: string
      /** Where the OpenAPI document is, if there is one. */
      openapiUrl: string | null
      headers: ToolHeader[]
    })
  /** Its command and its install are the catalog's (`cli-tools.ts`); `env` is always empty. */
  | (ToolBase & { kind: typeof ToolKind.Cli })

/** A tool the coding tools start or connect to as an MCP server. */
export type McpTool = Extract<
  AgentTool,
  { kind: typeof ToolKind.McpStdio | typeof ToolKind.McpHttp }
>

export const TOOL_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const TOOL_SLUG_MAX_LENGTH = 64
export const TOOL_NAME_MAX_LENGTH = 100
export const TOOL_INSTRUCTIONS_MAX_LENGTH = 300
/** Longest `env`, `headers` and `args`. */
export const TOOL_LIST_MAX = 20
/** Tools one convention holds. */
export const TOOLS_MAX = 30

/** A POSIX environment variable name, as the tools' settings reference it. */
export const TOOL_ENV_NAME = /^[A-Z_][A-Z0-9_]*$/
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_|~-]+$/
/** Only what a URL is made of: no space, quote, backtick or angle bracket. */
const URL_CHARACTERS = /^[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+$/
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']
/** npm names (scoped or not), PyPI names and OCI references without tag or digest. */
const PACKAGE_IDENTIFIERS: Readonly<Record<PackageRegistry, RegExp>> = {
  npm: /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/,
  pypi: /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/,
  oci: /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?::[0-9]+)?(?:\/[a-z0-9]+(?:[._/-][a-z0-9]+)*)*$/,
}
/**
 * An exact version: starts with a digit, no range operator and no wildcard part (`1.x`, `1.*`):
 * semantic versions, PyPI's (`1.0.0rc1`) and image tags such as `1.2.0-alpine`.
 */
const EXACT_VERSION = /^(?!.*(?:^|\.)[xX](?:\.|$))[0-9][0-9A-Za-z.+-]*$/
/** A command typed for a custom server: one word or path, nothing a shell would read. */
const COMMAND = /^[\w@./+-]+$/

const oneLine = z
  .string()
  .refine((text) => text.trim() !== '', { message: 'A line cannot be blank' })
  .refine((text) => !/[\r\n]/.test(text), { message: 'One line only' })

const url = z
  .string()
  .max(2000)
  .regex(URL_CHARACTERS)
  .refine(
    (text) => {
      if (!URL.canParse(text)) return false
      const parsed = new URL(text)
      if (parsed.username !== '' || parsed.password !== '') return false
      return (
        parsed.protocol === 'https:' ||
        (parsed.protocol === 'http:' && LOCAL_HOSTS.includes(parsed.hostname))
      )
    },
    { message: 'An https URL without credentials (http only for localhost)' },
  )

const envName = z.string().max(100).regex(TOOL_ENV_NAME)

const toolEnvSchema = z
  .object({
    name: envName,
    description: oneLine.max(TOOL_INSTRUCTIONS_MAX_LENGTH).nullable(),
    required: z.boolean(),
  })
  .strict()

const toolHeaderSchema = z
  .object({
    name: z.string().max(100).regex(HEADER_NAME),
    env: envName,
    /** Such as `Bearer `: words only, since AGENTS.md shows it in a code span. */
    prefix: z
      .string()
      .max(50)
      .regex(/^[A-Za-z0-9 ._-]*$/),
  })
  .strict()

const toolPackageSchema = z
  .object({
    registryType: z.enum(PackageRegistry),
    identifier: z.string().max(200),
    version: z.string().max(100).regex(EXACT_VERSION),
  })
  .strict()
  .refine((value) => PACKAGE_IDENTIFIERS[value.registryType].test(value.identifier), {
    message: 'Not a package name of this registry',
    path: ['identifier'],
  })

const base = {
  slug: z.string().max(TOOL_SLUG_MAX_LENGTH).regex(TOOL_SLUG),
  name: oneLine.max(TOOL_NAME_MAX_LENGTH),
  source: z.enum(ToolSource),
  instructions: oneLine.max(TOOL_INSTRUCTIONS_MAX_LENGTH).nullable(),
  env: z.array(toolEnvSchema).max(TOOL_LIST_MAX),
}

const headers = z.array(toolHeaderSchema).max(TOOL_LIST_MAX)

export const agentToolSchema: z.ZodType<AgentTool> = z
  .discriminatedUnion('kind', [
    z
      .object({
        ...base,
        kind: z.literal(ToolKind.McpStdio),
        package: toolPackageSchema.nullable(),
        command: z.string().max(200).regex(COMMAND).nullable(),
        args: z
          .array(
            z
              .string()
              .max(500)
              // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses.
              .refine((text) => !/[\0-\x1f\x7f]/.test(text), { message: 'No control character' }),
          )
          .max(TOOL_LIST_MAX),
      })
      .strict(),
    z.object({ ...base, kind: z.literal(ToolKind.McpHttp), url: url.nullable(), headers }).strict(),
    z
      .object({
        ...base,
        kind: z.literal(ToolKind.Api),
        url,
        openapiUrl: url.nullable(),
        headers,
      })
      .strict(),
    z
      .object({ ...base, kind: z.literal(ToolKind.Cli), env: z.array(toolEnvSchema).max(0) })
      .strict(),
  ])
  .superRefine((tool, ctx) => {
    if (JSON.stringify(tool).includes(MARKER_PREFIX)) {
      ctx.addIssue({ code: 'custom', message: `A tool cannot hold \`${MARKER_PREFIX}\`` })
    }
    const names = tool.env.map((variable) => variable.name)
    if (new Set(names).size !== names.length) {
      ctx.addIssue({ code: 'custom', path: ['env'], message: 'A variable is listed twice' })
    }
    if ('headers' in tool) {
      for (const [index, header] of tool.headers.entries()) {
        if (!names.includes(header.env)) {
          ctx.addIssue({
            code: 'custom',
            path: ['headers', index, 'env'],
            message: 'A header reads a variable of `env`',
          })
        }
      }
    }
    if (tool.kind === ToolKind.McpStdio) {
      if ((tool.package === null) === (tool.command === null)) {
        ctx.addIssue({ code: 'custom', message: 'Either a package or a command' })
      }
      if (tool.command !== null && tool.source !== ToolSource.Custom) {
        ctx.addIssue({
          code: 'custom',
          path: ['command'],
          message: 'Only a custom tool runs a command',
        })
      }
    }
    if (tool.kind === ToolKind.McpHttp && tool.url === null && tool.source !== ToolSource.Builtin) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'A remote server has a URL' })
    }
    if (tool.source === ToolSource.Builtin && !isBuiltin(tool)) {
      ctx.addIssue({ code: 'custom', path: ['slug'], message: 'Not a built-in tool' })
    }
    if (tool.kind === ToolKind.Cli && tool.source !== ToolSource.Builtin) {
      ctx.addIssue({
        code: 'custom',
        path: ['source'],
        message: 'A command line tool is a built-in one',
      })
    }
  })

/** The command every settings file starts a server with when it needs values. */
export const MCP_RUN_COMMAND = 'coreloom-uml'

/** The variable that holds the key the built-in server is called with (`read`, plus `write` to send proposals). */
export const CORELOOM_UML_KEY_ENV = 'CORELOOM_UML_API_KEY'

/**
 * Coreloom UML's own MCP server: the current diagrams, conventions and, with code maps, how the
 * code matches them. Its address is the instance's API, which the CLI reads from its manifest
 * (`apiUrl`): it always starts through `coreloom-uml mcp run`.
 */
export const CORELOOM_UML_TOOL: AgentTool = {
  kind: ToolKind.McpHttp,
  slug: 'coreloom-uml',
  name: 'Coreloom UML',
  source: ToolSource.Builtin,
  instructions:
    'Read the current diagrams and conventions before changing code a diagram describes and, with code maps, how the code matches them and which processes no diagram documents. With a key that has the write ability, propose changes to the architecture model for the owner to review.',
  url: null,
  env: [
    {
      name: CORELOOM_UML_KEY_ENV,
      description:
        'An API key of your account: `read`; add `write` to let the agent send proposals for your review.',
      required: true,
    },
  ],
  headers: [{ name: 'Authorization', env: CORELOOM_UML_KEY_ENV, prefix: 'Bearer ' }],
}

/** The tools attached by their slug, of which only the instructions change. */
export const BUILTIN_TOOLS: readonly AgentTool[] = [CORELOOM_UML_TOOL, GITHUB_CLI_TOOL]

const isBuiltin = (tool: AgentTool) =>
  BUILTIN_TOOLS.some((builtin) => builtin.slug === tool.slug && builtin.kind === tool.kind)

export const isMcpTool = (tool: AgentTool): tool is McpTool =>
  tool.kind === ToolKind.McpStdio || tool.kind === ToolKind.McpHttp

/** What a tool is, as the rendered files write it after its name. */
export function toolNature(tool: AgentTool): string {
  switch (tool.kind) {
    case ToolKind.McpStdio:
    case ToolKind.McpHttp:
      return `MCP server \`${tool.slug}\``
    case ToolKind.Api:
      return 'HTTP API'
    case ToolKind.Cli:
      return `command \`${CLI_COMMANDS[tool.slug] ?? tool.slug}\``
    default:
      return tool satisfies never
  }
}

/** How a coding tool starts or reaches an MCP server, whatever the tool's file format. */
export type McpServer = { name: string } & (
  | { transport: 'stdio'; command: string; args: string[] }
  | { transport: 'http'; url: string }
)

/**
 * The command and arguments that start a published package, without anything else installed. A
 * container only sees the variables `docker run` is told to pass on (`-e NAME`, whose value
 * Docker reads from its own environment), so `env` lists the ones it gets.
 */
function packageCommand(
  { registryType, identifier, version }: ToolPackage,
  env: readonly string[],
) {
  switch (registryType) {
    case PackageRegistry.Npm:
      return { command: 'npx', args: ['-y', `${identifier}@${version}`] }
    case PackageRegistry.Pypi:
      return { command: 'uvx', args: [`${identifier}==${version}`] }
    case PackageRegistry.Oci:
      return {
        command: 'docker',
        args: [
          'run',
          '-i',
          '--rm',
          ...env.flatMap((name) => ['-e', name]),
          `${identifier}:${version}`,
        ],
      }
  }
}

/**
 * How a local server starts: its package, or its custom command, then its fixed arguments.
 * `env`: the variables it is started with, which a container must be told to pass on.
 */
export function serverCommand(
  tool: Extract<AgentTool, { kind: typeof ToolKind.McpStdio }>,
  env: readonly string[] = [],
): { command: string; args: string[] } {
  const start = tool.package
    ? packageCommand(tool.package, env)
    : { command: tool.command ?? '', args: [] }
  return { command: start.command, args: [...start.args, ...tool.args] }
}

/** Whether the server needs values: then only `coreloom-uml mcp run` starts it. */
export const needsValues = (tool: AgentTool) =>
  tool.env.length > 0 || ('headers' in tool && tool.headers.length > 0)

/** The MCP servers the tools become, in the tools' order; an API or a command line tool is none. */
export function mcpServers(tools: readonly AgentTool[]): McpServer[] {
  return tools.flatMap((tool): McpServer[] => {
    if (!isMcpTool(tool)) return []
    if (needsValues(tool) || tool.source === ToolSource.Builtin) {
      return [
        {
          name: tool.slug,
          transport: 'stdio',
          command: MCP_RUN_COMMAND,
          args: ['mcp', 'run', tool.slug],
        },
      ]
    }
    if (tool.kind === ToolKind.McpHttp) {
      return tool.url === null ? [] : [{ name: tool.slug, transport: 'http', url: tool.url }]
    }
    return [{ name: tool.slug, transport: 'stdio', ...serverCommand(tool) }]
  })
}

/** The hosts PyPI packages are downloaded from. npm's registry is already allowed. */
const PYPI_HOSTS = ['pypi.org', 'files.pythonhosted.org']
/** A host name the firewall script accepts, and none it reaches anyway (the loopback). */
const FIREWALL_HOST = /^[a-z0-9.-]+$/

/**
 * The hosts the tools reach from the sandboxed container: remote servers, APIs and the registries
 * of the packages started there. An image (`oci`) is not pulled in the container, which has no
 * Docker, so it adds nothing. Neither does a command line tool: the firewall script lets GitHub's
 * ranges through by itself. A tool served by `instance`, on its port, adds nothing either: the
 * script has a rule for that port alone, while a host listed here is let through on every port and
 * must resolve for the container to start.
 */
export function toolHosts(
  tools: readonly AgentTool[],
  instance?: { host: string; port: number },
): string[] {
  const hosts = tools.flatMap((tool) => {
    switch (tool.kind) {
      case ToolKind.McpStdio:
        return tool.package?.registryType === PackageRegistry.Pypi ? PYPI_HOSTS : []
      case ToolKind.McpHttp:
      case ToolKind.Api: {
        if (tool.url === null) return []
        const { hostname, port } = new URL(tool.url)
        // Only the loopback, left out below, is served over http: no port means 443.
        const served = hostname === instance?.host && (Number(port) || 443) === instance.port
        return served ? [] : [hostname]
      }
      case ToolKind.Cli:
        return []
      default:
        return tool satisfies never
    }
  })
  return [
    ...new Set(
      hosts.filter(
        (host) => FIREWALL_HOST.test(host) && !LOCAL_HOSTS.includes(host) && host.includes('.'),
      ),
    ),
  ]
}

/**
 * The tools that fit their schema, in input order; a second tool with a slug already taken is
 * left out, and so is everything past `TOOLS_MAX`. The parsed value is kept, never the input.
 */
export function parseTools(tools: readonly unknown[]): AgentTool[] {
  const parsed: AgentTool[] = []
  for (const tool of tools) {
    const result = agentToolSchema.safeParse(tool)
    if (result.success && !parsed.some((kept) => kept.slug === result.data.slug)) {
      parsed.push(result.data)
    }
    if (parsed.length === TOOLS_MAX) break
  }
  return parsed
}
