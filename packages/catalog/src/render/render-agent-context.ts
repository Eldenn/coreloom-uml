import { GITHUB_CLI_TOOL } from '../cli-tools.ts'
import { type AppliedSlot, acceptedLines, acceptedProblem } from '../ready-rules.ts'
import { roleMatrix } from '../roles/matrix.ts'
import {
  type Right,
  type RightStatus,
  type Role,
  type RoleInput,
  roleSchema,
} from '../roles/role.ts'
import { type RoleToolStatus, roleToolMatrix } from '../roles/tools.ts'
import type { AcceptedRule, RulePack } from '../schemas.ts'
import { Section, sectionOrder } from '../sections.ts'
import { SKILL_FOLDERS } from '../skills.ts'
import { PACKAGE_MANAGERS, splitCommands } from '../targets/commands.ts'
import { TARGET_TEMPLATES } from '../targets/index.ts'
import type { Recommendation, TargetContext } from '../targets/types.ts'
import { AGENTS_FILE, AgentFileKind, TARGETS, Target } from '../targets.ts'
import { parseOrganisation, type Team } from '../teams/team.ts'
import {
  type AgentTool,
  CORELOOM_UML_TOOL,
  isMcpTool,
  MCP_RUN_COMMAND,
  mcpServers,
  needsValues,
  parseTools,
  ToolKind,
  ToolSource,
  toolHosts,
  toolNature,
} from '../tools.ts'
import { workflowProblems } from '../workflows/problems.ts'
import { type Workflow, workflowSchema } from '../workflows/workflow.ts'
import {
  DEPENDENCY_CRUISER_FILE,
  type PackageDiagramShape,
  renderDependencyCruiser,
} from './architecture-boundaries.ts'
import { type AgentContextModel, modelLines, proposalLines } from './architecture-model.ts'
import { type GatesInput, renderGates } from './gates.ts'
import { hashManagedBlock, wrapManagedBlock } from './managed-block.ts'
import { blockMarkdown, inlineMarkdown, stripMarkers } from './markdown.ts'
import { publicInstanceUrl, renderSandbox, sandboxInstance } from './sandbox.ts'
import { placeOf, renderTeams, WORKFLOWS_OF_MAIN } from './team.ts'
import { renderWorkflow, workflowSkillName } from './workflow.ts'

export type AgentContextProject = {
  /** Absent outside any project, and from inputs stored before the container needed it. */
  id?: number
  name: string
  description: string | null
  architectures: {
    title: string
    description: string | null
    /** `packages`: what a package diagram draws, from which dependency rules are rendered. */
    diagrams: { kind: string; title: string; packages?: PackageDiagramShape }[]
  }[]
  /**
   * What the architecture has to hold, the ones that must hold first. Absent from inputs stored
   * before it existed, and for a project that records none.
   */
  requirements?: { priority: string; statement: string; measure: string | null }[]
  /**
   * The decisions taken (accepted ones only), oldest first; absent like `requirements`. `elements`:
   * the labels of the architecture model's elements it names, absent when it names none.
   */
  decisions?: {
    title: string
    chosen: string | null
    consequences: string | null
    elements?: string[]
  }[]
  /**
   * The project's architecture model, written at the top of the `Architecture` section. Absent
   * from inputs stored before it existed, and for a project without a model.
   */
  model?: AgentContextModel
  /**
   * Whether coding agents may propose changes to the architecture model, set by the API from the
   * owner's flags (the catalog reads none). With the built-in Coreloom UML tool attached, the
   * `Architecture` section then says when to propose one. Absent otherwise, so the inputs of every
   * other configuration stay what they were.
   */
  architectureAgents?: true
}

export type AgentContextInput = {
  project: AgentContextProject
  /** The catalog's rule packs, in the order their sections are rendered in. */
  packs: readonly RulePack[]
  /** The ready-made rules the configuration holds, in any order. */
  ready: readonly AcceptedRule[]
  /** The owner's own rules, in position order. */
  rules: readonly { section: string; text: string }[]
  notes: string | null
  targets: readonly Target[]
  /**
   * In the order they are rendered in; a role that does not fit `roleSchema` is left out, and so
   * is one whose slug an earlier role has.
   */
  roles: readonly RoleInput[]
  /**
   * The tools attached, in the order they are rendered in; a tool that does not fit
   * `agentToolSchema` is left out, and so is one whose slug an earlier tool has. Absent from
   * inputs stored before tools existed.
   */
  tools?: readonly AgentTool[]
  /**
   * The public address of the instance's API, from its settings: the development container reads it
   * for the GitHub CLI, and the CI workflow to fix where the API key is sent. Absent from inputs
   * that hold neither, or were stored before the one they hold needed it.
   */
  apiUrl?: string
  /**
   * The workflows the agents follow, in the order they are listed in. One that does not fit
   * `workflowSchema`, has a problem (a draft) or has an earlier one's slug is left out. Absent
   * from inputs stored before workflows existed, and for a configuration that has none.
   */
  workflows?: readonly Workflow[]
  /**
   * The teams of the agents, in the order they are listed in. One that does not fit `teamSchema`,
   * names an agent that is not there, or shares one with an earlier team is left out. Absent from
   * inputs stored before teams existed, and for a configuration that has none.
   */
  teams?: readonly Team[]
  /** The slug of the role the main session takes. */
  head?: string
}

export type AgentContextFile = {
  path: string
  kind: AgentFileKind
  /**
   * The managed block, followed by one line break. For a JSON settings file, the JSON object
   * whose entries are merged into the file instead. For a role or a workflow, the whole file, which
   * is managed from its first line to its last.
   */
  content: string
  /** `sha256:<hex>` of the content without its trailing line break. */
  blockHash: string
}

export type AgentContextFragment = {
  slot: string
  rule: string
  section: string
  text: string
}

/** What one tool does with one role: how to start it, and what becomes of each right. */
export type AgentContextRole = {
  slug: string
  target: Target
  /** The command that starts the tool as this role; `null` when the tool has none. */
  launch: string | null
  matrix: Record<Right, RightStatus>
  /** What becomes of each tool attached to the configuration, in their order. */
  tools: RoleToolStatus[]
}

export type AgentContextOutput = {
  files: AgentContextFile[]
  recommendations: Recommendation[]
  /** One entry per role and target that can run it: roles in input order, targets in catalog order. */
  roles: AgentContextRole[]
  /** Every line the ready-made rules wrote, in render order; `impact` compares them. */
  fragments: AgentContextFragment[]
}

/** Longest name, title or description rendered in the `Project` section. */
const PROJECT_TEXT_MAX_LENGTH = 300
/** A requirement or a decision's consequences, as one line of the `Project` section. */
const DESIGN_TEXT_MAX_LENGTH = 500
/** Requirements, and decisions, listed: past it the section says how many were left out. */
export const DESIGN_ITEMS_MAX = 30
/** Elements of the architecture model named after one decision. */
const DECISION_ELEMENTS_MAX = 10

/** Longest accepted rule, once folded to one line. */
const RULE_MAX_LENGTH = 300

const PICK_WORKFLOW =
  'Before you start a piece of work, pick the one workflow below that fits it and say which. When none fits, work without one; when several could, ask the person.'

export const NOTES_INTRO = 'The notes below were written by the project owner.'

/**
 * Renders a configuration into its files. Pure: no date, no id, no network, no randomness, so
 * the same input always gives the same bytes. Targets are taken in catalog order whatever the
 * input order, and ready-made rules that cannot be held together, a rule whose section the
 * catalog does not have, or a role that does not fit its schema, is left out.
 */
export function renderAgentContext(input: AgentContextInput): AgentContextOutput {
  const sections = sectionOrder(input.packs)
  const bodies = new Map<string, string[]>(sections.map((section) => [section, []]))

  const fragments = collectFragments(input)
  for (const fragment of fragments) bodies.get(fragment.section)?.push(fragment.text)

  const tools = parseTools(input.tools ?? [])
  const builtin = tools.some(
    (tool) => tool.source === ToolSource.Builtin && tool.slug === CORELOOM_UML_TOOL.slug,
  )
  bodies
    .get(Section.Architecture)
    ?.unshift(
      ...modelLines(input.project.model),
      ...proposalLines(input.project.architectureAgents, builtin),
    )

  const targets = TARGETS.filter((target) => input.targets.includes(target))
  const context = targetContext(input, tools)
  const container = heldRule(input, 'security.sandbox') === 'container'
  const parsedRoles = parseRoles(input.roles)
  const organisation = parseOrganisation(
    { teams: input.teams ?? [], head: input.head ?? null },
    parsedRoles.map((role) => role.slug),
  )
  const roles: AgentContextRole[] = []
  const roleFiles: { role: string; target: Target; file: AgentContextFile }[] = []
  for (const role of parsedRoles) {
    const place = placeOf(role.slug, organisation, parsedRoles)
    for (const target of targets) {
      const rendered = TARGET_TEMPLATES[target].role?.(role, { ...context, container, place })
      if (!rendered) continue
      for (const { path, content } of rendered.files) {
        const blockHash = hashManagedBlock(content)
        const file = { path, kind: AgentFileKind.Role, content: `${content}\n`, blockHash }
        roleFiles.push({ role: role.slug, target, file })
      }
      roles.push({
        slug: role.slug,
        target,
        launch: rendered.launch,
        matrix: roleMatrix(role, rendered.enforced),
        tools: roleToolMatrix(role, tools, rendered.enforcedTools),
      })
    }
  }
  const pathsOf = (slug: string, readers: readonly Target[]) =>
    roleFiles
      .filter((item) => item.role === slug && readers.includes(item.target))
      .map((item) => item.file.path)
  const teams = renderTeams(
    organisation,
    new Map(parsedRoles.map(({ slug }) => [slug, pathsOf(slug, targets)])),
  )

  const workflows = parseWorkflows(input.workflows ?? [])
  bodies
    .get(Section.Workflow)
    ?.push(
      ...(workflows.length > 0 && organisation.teams.length > 0 && teams
        ? [WORKFLOWS_OF_MAIN]
        : []),
      ...workflowLines(workflows),
    )

  for (const rule of input.rules) {
    if (rule.section === Section.ProjectNotes || rule.section === Section.Teams) continue
    const text = inlineMarkdown(rule.text, RULE_MAX_LENGTH)
    if (text) bodies.get(rule.section)?.push(text)
  }

  const boundaries = renderDependencyCruiser(
    input.project.architectures.flatMap((architecture) =>
      architecture.diagrams.flatMap((diagram) => (diagram.packages ? [diagram.packages] : [])),
    ),
  )
  if (boundaries) {
    bodies
      .get(Section.Architecture)
      ?.push(
        `Dependencies between packages are checked against the package diagrams: run \`${boundaries.command}\` (dependency-cruiser, rules in \`${DEPENDENCY_CRUISER_FILE}\`) before handing work back, and fix the code, not the rules, when it reports a violation.`,
      )
  }

  const declared = targets.some((target) => target !== Target.Generic)
  const markdown = sections
    .flatMap((section) => [
      ...(section === Section.ProjectNotes ? [renderTools(tools, declared)] : []),
      section === Section.Teams
        ? teams && `## ${section}\n\n${teams}`
        : renderSection(section, bodies.get(section) ?? [], input),
    ])
    .filter((block): block is string => block !== null)
    .join('\n\n')

  const files: AgentContextFile[] = [toFile(AGENTS_FILE, AgentFileKind.Generic, markdown)]
  for (const target of targets) {
    const pointer = TARGET_TEMPLATES[target].pointer
    if (pointer && !files.some((file) => file.path === pointer.path)) {
      files.push(toFile(pointer.path, AgentFileKind.Pointer, pointer.body))
    }
  }

  for (const target of targets) {
    for (const settings of [TARGET_TEMPLATES[target].settings?.(context) ?? []].flat()) {
      // Two tools may read the same file (`.mcp.json`): it is rendered once, as they both write it.
      const same = files.find((file) => file.path === settings.path)
      if (same) {
        if (same.content !== `${settings.content}\n`) {
          throw new Error(`Two targets render ${settings.path} differently`)
        }
        continue
      }
      files.push({
        path: settings.path,
        kind: AgentFileKind.Settings,
        content: `${settings.content}\n`,
        blockHash: hashManagedBlock(settings.content),
      })
    }
  }

  if (boundaries) {
    const { content, blockHash } = boundaries
    files.push({ path: DEPENDENCY_CRUISER_FILE, kind: AgentFileKind.Config, content, blockHash })
  }

  const recommendations = targets.flatMap((target) =>
    TARGET_TEMPLATES[target].recommendations(context).map((item) => ({ target, ...item })),
  )
  const values = toolValues(tools, targets, container)
  if (values) recommendations.push(values)

  const gates = renderGates(gatesInput(input, context.checks, boundaries?.command ?? null))
  for (const gate of gates.files) files.push({ ...gate, kind: AgentFileKind.Config })
  recommendations.push(...gates.recommendations)

  if (container) {
    const cliTools = tools.filter((tool) => tool.kind === ToolKind.Cli).map((tool) => tool.slug)
    const instance = cliTools.includes(GITHUB_CLI_TOOL.slug)
      ? sandboxInstance(input.apiUrl ?? '')
      : undefined
    const sandbox = renderSandbox({
      targets,
      packageManager: heldRule(input, 'tooling.package-manager'),
      network: heldRule(input, 'security.network'),
      toolHosts: toolHosts(tools, instance),
      cliTools,
      instance,
      projectId: input.project.id,
    })
    for (const { path, content } of sandbox.files) {
      files.push({
        path,
        kind: AgentFileKind.Config,
        content: `${content}\n`,
        blockHash: hashManagedBlock(content),
      })
    }
    recommendations.push(sandbox.recommendation)
  }

  files.push(...roleFiles.map(({ file }) => file))
  if (parsedRoles.length > 0) {
    for (const target of targets) {
      const { name, role } = TARGET_TEMPLATES[target]
      if (role) continue
      recommendations.push({
        target,
        title: 'Roles',
        body: targets.includes(Target.Generic)
          ? `${name} cannot load roles yet: use each role's plain file in \`.agents/roles/\`.`
          : `${name} cannot load roles yet: choose the AGENTS.md target to get each role as a plain file in \`.agents/roles/\`.`,
      })
    }
  }

  // One copy per skills folder: several tools read `.agents/skills`.
  for (const folder of new Set(targets.map((target) => SKILL_FOLDERS[target]))) {
    const readers = targets.filter((target) => SKILL_FOLDERS[target] === folder)
    for (const workflow of workflows) {
      const content = renderWorkflow(workflow, {
        tools,
        roles: parsedRoles.map(({ slug, name }) => {
          const kind = placeOf(slug, organisation, parsedRoles)?.kind
          return {
            slug,
            name,
            files: pathsOf(slug, readers),
            place: kind === 'member' ? undefined : kind,
          }
        }),
        teams: organisation.teams.map(({ slug, name, lead }) => ({
          slug,
          name,
          lead: (teams && parsedRoles.find((role) => role.slug === lead)) || null,
        })),
      })
      files.push({
        path: `${folder}/${workflowSkillName(workflow.slug)}/SKILL.md`,
        kind: AgentFileKind.Role,
        content: `${content}\n`,
        blockHash: hashManagedBlock(content),
      })
    }
  }

  return { files, recommendations, roles, fragments }
}

/**
 * The parsed value is rendered, never the input: its slug becomes a path. The first role of a slug
 * is kept: a second one would render the same paths again.
 */
function parseRoles(roles: readonly RoleInput[]): Role[] {
  const kept: Role[] = []
  for (const role of roles) {
    const parsed = roleSchema.safeParse(role)
    if (parsed.success && !kept.some((other) => other.slug === parsed.data.slug)) {
      kept.push(parsed.data)
    }
  }
  return kept
}

/** The finished workflows, parsed (a slug becomes a path), the first of each slug. */
function parseWorkflows(workflows: readonly Workflow[]): Workflow[] {
  const kept: Workflow[] = []
  for (const workflow of workflows) {
    const parsed = workflowSchema.safeParse(workflow)
    if (!parsed.success || workflowProblems(parsed.data).length > 0) continue
    if (!kept.some((other) => other.slug === parsed.data.slug)) kept.push(parsed.data)
  }
  return kept
}

function workflowLines(workflows: readonly Workflow[]): string[] {
  const lines = workflows.map(
    ({ slug, name, description }) =>
      `**${inlineMarkdown(name)}**: ${inlineMarkdown(description)} Follow the \`${workflowSkillName(slug)}\` skill, step by step.`,
  )
  return lines.length > 1 ? [PICK_WORKFLOW, ...lines] : lines
}

function collectFragments(input: AgentContextInput): AgentContextFragment[] {
  const fragments: AgentContextFragment[] = []
  for (const pack of input.packs) {
    for (const group of pack.groups) {
      const accepted = input.ready.filter((item) => item.slot === group.slot)
      for (const { rule, text } of acceptedLines(group, accepted)) {
        fragments.push({ slot: group.slot, rule, section: group.section, text })
      }
    }
  }
  return fragments
}

/** Longest tool name and instructions, as written in the `Tools` section. */
const TOOL_TEXT_MAX_LENGTH = 300

/**
 * What the agent is told of each tool: when to use it, the command of a command line tool and, for
 * an API, where it is and which variable holds its token. Never a value: the variables are named
 * only.
 */
function renderTools(tools: readonly AgentTool[], declared: boolean): string | null {
  if (tools.length === 0) return null
  const servers = tools.filter(isMcpTool)
  const apis = tools.filter((tool) => tool.kind === ToolKind.Api)
  const intro = [
    ...(servers.length > 0
      ? [
          `${declared ? "The MCP servers below are declared in each coding tool's settings in this repository." : 'The MCP servers below are meant for this repository: register them in your coding tool under these names.'}${declared && servers.some(needsValues) ? ` A server that needs a token or a key starts through \`${MCP_RUN_COMMAND} mcp run\`, which fetches it when the server starts: it is never in this repository or in your environment, so do not look for it, and ask the person when a server cannot start.` : ''}`,
        ]
      : []),
    ...(apis.length > 0
      ? [
          'The HTTP APIs below are yours to call. Their token is read from the environment variable named: never print it, log it, write it to a file or send it to any other host, and ask the person when it is not set.',
        ]
      : []),
  ]
  const lines = tools.map((tool) => {
    const name = inlineMarkdown(tool.name, TOOL_TEXT_MAX_LENGTH) || tool.slug
    const instructions = tool.instructions
      ? ` ${inlineMarkdown(tool.instructions, TOOL_TEXT_MAX_LENGTH)}`
      : ''
    if (tool.kind !== ToolKind.Api) return `- **${name}** (${toolNature(tool)}).${instructions}`
    const schema = tool.openapiUrl ? `, described by <${tool.openapiUrl}>` : ''
    const headers = tool.headers.map(
      (header) => `\`${header.name}: ${header.prefix}$${header.env}\``,
    )
    const send = headers.length > 0 ? ` Send ${headers.join(', ')}.` : ''
    return `- **${name}** (${toolNature(tool)} at <${tool.url}>${schema}).${instructions}${send}`
  })
  return [`## ${Section.Tools}`, ...intro, lines.join('\n')].join('\n\n')
}

/**
 * How the servers that need values get them, once for every tool: the CLI on the machine, its
 * key, and what the container does not give it.
 */
function toolValues(
  tools: readonly AgentTool[],
  targets: readonly Target[],
  container: boolean,
): Recommendation | null {
  const run = tools.filter(
    (tool) => isMcpTool(tool) && needsValues(tool) && mcpServers([tool]).length > 0,
  )
  if (run.length === 0 || targets.every((target) => target === Target.Generic)) return null
  const variables = [...new Set(run.flatMap((tool) => tool.env.map((variable) => variable.name)))]
  return {
    target: Target.Generic,
    title: 'Tool values',
    body: [
      `${run.map((tool) => `\`${tool.slug}\``).join(', ')} ${run.length > 1 ? 'start' : 'starts'} through \`${MCP_RUN_COMMAND} mcp run <tool>\`: the Coreloom UML CLI asks your instance for ${variables.map((name) => `\`${name}\``).join(', ')} each time the server starts, keeps them in memory and hands them to that server only. No value is written in a file, and none is in the environment of your coding tool.`,
      `Install the CLI on your machine (\`npm install --global @coreloom-uml/cli\`), enter the values in the Tools card of these conventions, then store an API key with the \`secrets\` ability, created on your account page, with \`${MCP_RUN_COMMAND} config set-key --secrets\` (it is sent to this instance only): not in \`CORELOOM_UML_API_KEY\`, which your coding tool would see. Without the API, these servers do not start.`,
      ...(container
        ? [
            'The development container gets no key from your machine: in it, these servers do not start unless you store a key there too, which the assistant could then read.',
          ]
        : []),
    ].join('\n\n'),
  }
}

function renderSection(section: string, lines: string[], input: AgentContextInput): string | null {
  if (section === Section.Project) return renderProject(input.project, lines)
  if (section === Section.ProjectNotes) {
    const notes = input.notes ? blockMarkdown(input.notes) : ''
    return notes ? `## ${section}\n\n${NOTES_INTRO}\n\n${notes}` : null
  }
  if (lines.length === 0) return null
  return `## ${section}\n\n${lines.map((line) => `- ${line}`).join('\n')}`
}

function renderProject(project: AgentContextProject, rules: string[]): string {
  const name = inlineMarkdown(project.name, PROJECT_TEXT_MAX_LENGTH) || 'Untitled project'
  const description = describe(project.description)
  const parts = [`## ${Section.Project}`, `This repository is **${name}**${description}`]

  if (project.architectures.length > 0) {
    const architectures = project.architectures.map((architecture) => {
      const title = inlineMarkdown(architecture.title, PROJECT_TEXT_MAX_LENGTH) || 'Untitled'
      const diagrams = architecture.diagrams.map((diagram) => {
        const diagramTitle = inlineMarkdown(diagram.title, PROJECT_TEXT_MAX_LENGTH) || 'Untitled'
        return `  - ${diagramTitle} (${inlineMarkdown(diagram.kind, 40)} diagram)`
      })
      return [`- **${title}**${describe(architecture.description)}`, ...diagrams].join('\n')
    })
    parts.push(`Its architectures, as described in Coreloom UML:\n\n${architectures.join('\n')}`)
  }

  const requirements = (project.requirements ?? []).map(({ priority, statement, measure }) => {
    const met = measure ? ` Met when: ${inlineMarkdown(measure, DESIGN_TEXT_MAX_LENGTH)}` : ''
    const level = priority === 'must' ? 'Must' : 'Should'
    return `- ${level}: ${inlineMarkdown(statement, DESIGN_TEXT_MAX_LENGTH)}${met}`
  })
  if (requirements.length > 0)
    parts.push(`What its architecture has to hold:\n\n${listed(requirements)}`)

  const decisions = (project.decisions ?? []).map(({ title, chosen, consequences, elements }) => {
    const choice = chosen ? ` ${inlineMarkdown(chosen, PROJECT_TEXT_MAX_LENGTH)}.` : ''
    const cost = consequences ? ` ${inlineMarkdown(consequences, DESIGN_TEXT_MAX_LENGTH)}` : ''
    const shown = (elements ?? [])
      .slice(0, DECISION_ELEMENTS_MAX)
      .map((label) => inlineMarkdown(label, PROJECT_TEXT_MAX_LENGTH))
    const left = (elements ?? []).length - shown.length
    const named = left > 0 ? [...shown, `(${String(left)} more)`] : shown
    const about = named.length > 0 ? ` (About: ${named.join(', ')}.)` : ''
    return `- **${inlineMarkdown(title, PROJECT_TEXT_MAX_LENGTH)}**${choice}${cost}${about}`
  })
  if (decisions.length > 0)
    parts.push(
      `Architecture decisions already taken. Keep to them, and stop and ask before a change that goes against one:\n\n${listed(decisions)}`,
    )

  if (rules.length > 0) parts.push(rules.map((line) => `- ${line}`).join('\n'))
  return parts.join('\n\n')
}

/** The first `DESIGN_ITEMS_MAX` lines, then how many more Coreloom UML holds. */
function listed(lines: string[]): string {
  const more = lines.length - DESIGN_ITEMS_MAX
  return [
    ...lines.slice(0, DESIGN_ITEMS_MAX),
    ...(more > 0 ? [`- (${String(more)} more in Coreloom UML)`] : []),
  ].join('\n')
}

function describe(description: string | null): string {
  const text = description ? inlineMarkdown(description, PROJECT_TEXT_MAX_LENGTH) : ''
  return text ? `: ${text}` : '.'
}

type Held = Pick<AgentContextInput, 'packs' | 'ready'>

/** The rules of a slot the configuration holds, when they can be held together. */
function held(input: Held, slot: AppliedSlot): AcceptedRule[] {
  for (const pack of input.packs) {
    const group = pack.groups.find((item) => item.slot === slot)
    if (!group) continue
    const accepted = input.ready.filter((item) => item.slot === slot)
    return acceptedProblem(group, accepted) === null ? accepted : []
  }
  return []
}

/** The id of the one rule held for a slot. */
function heldRule(input: Held, slot: AppliedSlot): string | undefined {
  return held(input, slot)[0]?.rule
}

/**
 * The repository's checks: the commands of the `tooling.checks` rule that `splitCommands` keeps,
 * the ones every rendered settings file, hook and workflow runs.
 */
export function repositoryChecks(input: Held): string[] {
  const checks = held(input, 'tooling.checks')[0]?.value
  return typeof checks === 'string' ? splitCommands(stripMarkers(checks)) : []
}

function targetContext(input: AgentContextInput, tools: readonly AgentTool[]): TargetContext {
  const packageManager = heldRule(input, 'tooling.package-manager')
  return {
    tools,
    checks: repositoryChecks(input),
    otherPackageManagers: PACKAGE_MANAGERS.some((manager) => manager === packageManager)
      ? PACKAGE_MANAGERS.filter((manager) => manager !== packageManager)
      : [],
    autonomy: heldRule(input, 'workflow.autonomy') ?? null,
  }
}

/** What the hooks and the CI workflow check: only what a rule states without ambiguity. */
function gatesInput(
  input: AgentContextInput,
  checks: readonly string[],
  boundariesCommand: string | null,
): GatesInput {
  const packageManager = heldRule(input, 'tooling.package-manager')
  return {
    checks,
    packageManager: PACKAGE_MANAGERS.find((manager) => manager === packageManager) ?? null,
    boundariesCommand,
    conventionalCommits: heldRule(input, 'git.commit-messages') === 'conventional',
    noAttribution: heldRule(input, 'git.attribution') === 'agree',
    ciWorkflow: heldRule(input, 'git.ci-workflow') === 'github-actions',
    apiUrl: publicInstanceUrl(input.apiUrl ?? '') ?? null,
    secretScan:
      held(input, 'git.never-commit').some((item) => item.rule === 'secrets') ||
      heldRule(input, 'security.secrets') === 'agree',
  }
}

function toFile(path: string, kind: AgentFileKind, body: string): AgentContextFile {
  const block = wrapManagedBlock(body)
  return { path, kind, content: `${block}\n`, blockHash: hashManagedBlock(block) }
}
