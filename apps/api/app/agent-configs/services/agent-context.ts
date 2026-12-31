import {
  type AcceptedRule,
  type AgentContextFile,
  type AgentContextOutput,
  type AgentContextProject,
  type AgentTool,
  CATALOG_VERSION,
  type ComputedAffinities,
  GITHUB_CLI_TOOL,
  heldTopics,
  MANAGED_BLOCK_BEGIN,
  MANAGED_BLOCK_END,
  matchSkills,
  type PackageDiagramShape,
  type Role,
  type RoleSuggestion,
  RULE_PACKS,
  renderAgentContext,
  repositoryChecks,
  Section,
  type Skill,
  type SkillSuggestions,
  sectionOrder,
  suggestRoles,
  type Team,
  ToolKind,
  teamSchema,
  type Workflow,
  workflowProblems,
} from '@coreloom-uml/catalog'
import type { PackageDiagram } from '@coreloom-uml/uml'
import type { Target } from '#app/agent-configs/constants/agent-config'
import type AgentConfig from '#app/agent-configs/models/agent-config'
import type AgentConfigGeneration from '#app/agent-configs/models/agent-config-generation'
import { heldReadyRules } from '#app/agent-configs/serializers/agent-config-serializer'
import { whereConfigArchitecture } from '#app/agent-configs/services/agent-config-diagrams'
import { agentTeamsEnabled } from '#app/agent-configs/services/teams-flag'
import { agentContextProposals } from '#app/architecture-proposals/services/proposal-context'
import Architecture from '#app/architectures/models/architecture'
import { agentContextDesign } from '#app/decisions/services/project-design'
import { agentContextModel } from '#app/model/services/model-context'
import type Project from '#app/projects/models/project'
import { publicApiUrl } from '#app/shared/http/public-api-url'
import User from '#app/users/models/user'

/** Everything a configuration's files are rendered from, for one project. */
export type AgentConfigInputs = SharedInputs & { project: AgentContextProject }

/** What every project that follows the configuration shares. */
export type SharedInputs = {
  /** The ready-made rules held, in catalog order. */
  ready: AcceptedRule[]
  /** The owner's own rules, in position order. */
  rules: { section: string; text: string }[]
  notes: string | null
  targets: Target[]
  /** In id order; generations stored before roles hold none. */
  roles?: Role[]
  /**
   * In id order, frozen with the generation: `coreloom-uml mcp run` starts a server as the
   * generation it pulled describes it. Generations stored before tools hold none.
   */
  tools?: AgentTool[]
  /**
   * The API's public address (`publicApiUrl`), which the development container signs the GitHub CLI in
   * through and the CI workflow sends its API key to; absent without that tool and that rule, and
   * from generations stored before the address was. Those replay a workflow that takes the address
   * from a repository variable, so the impact shows the workflow as changed.
   */
  apiUrl?: string
  /** The finished ones, in id order; the key is absent when there is none. */
  workflows?: Workflow[]
  /** The complete ones, in id order; the key is absent when there is none. */
  teams?: Team[]
  /** The slug of the role the main session takes; absent without one. */
  head?: string
}

/**
 * The inputs as a generation stores them, so its render can be replayed with the current
 * catalog to tell what changed since. A generation stored before ready-made rules holds none
 * (it held questionnaires and answers, which are no longer read): it replays without them.
 */
export type StoredAgentConfigInputs = Omit<AgentConfigInputs, 'ready'> & { ready?: AcceptedRule[] }

export const FileChange = {
  Modified: 'modified',
  Added: 'added',
  Removed: 'removed',
} as const
export type FileChange = (typeof FileChange)[keyof typeof FileChange]

/** What regenerating now would change compared with the latest generation. */
export type AgentConfigImpact = {
  /** The source, the catalog or the project changed since the latest generation. */
  stale: boolean
  /** The slots of the groups whose ready-made rules write different lines. */
  changedSlots: string[]
  files: { path: string; sections: string[]; change: FileChange }[]
}

function packageShape(diagram: PackageDiagram): PackageDiagramShape {
  return {
    elements: diagram.elements.map(({ id, kind, label, parent }) => ({
      id,
      kind,
      ...(label === undefined ? {} : { label }),
      ...(parent === undefined ? {} : { parent }),
    })),
    relations: diagram.relations.map(({ from, to }) => ({ from, to })),
  }
}

/**
 * What the `Project` section shows for one of the configuration's projects: its name and
 * description (the configuration's name outside any project), then the architectures it reads from with the kind and title of
 * their diagrams. Of their content, only what a package diagram draws (its elements and the
 * arrows between them), which the dependency rules are rendered from. Then, for a project
 * that records them, its requirements and its accepted decisions (`agentContextDesign`), its
 * architecture model (`agentContextModel`) and whether its agents may propose changes to that
 * model (`agentContextProposals`).
 */
export async function projectContext(
  config: AgentConfig,
  project: Project | null,
): Promise<AgentContextProject> {
  const architectures = await whereConfigArchitecture(
    Architecture.query(),
    config,
    project ? [project] : [],
  )
    .orderBy('createdAt', 'asc')
    .orderBy('id', 'asc')
    .preload('diagrams', (query) => query.orderBy('position', 'asc').orderBy('id', 'asc'))
  const owner = project && (await User.findOrFail(config.userId))
  return {
    ...(project && { id: project.id }),
    name: project?.name ?? config.name,
    description: project?.description ?? null,
    architectures: architectures.map((architecture) => ({
      title: architecture.title,
      description: architecture.description,
      diagrams: architecture.diagrams.map((diagram) => ({
        kind: diagram.kind,
        title: diagram.title,
        ...(diagram.content?.kind === 'package' ? { packages: packageShape(diagram.content) } : {}),
      })),
    })),
    ...(project && (await agentContextDesign(project.id, config.userId))),
    ...(project && owner && (await agentContextModel(project.id, owner))),
    ...(owner && (await agentContextProposals(owner))),
  }
}

/** The context of no project at all, for what is about the shared rules only: no architecture. */
export function neutralContext(config: AgentConfig): AgentContextProject {
  return { name: config.name, description: null, architectures: [] }
}

/**
 * Loads the teams and the head role, once the roles are; none of them while `agent-teams` is off for the owner, whatever
 * is stored.
 */
async function loadOrganisation(config: AgentConfig) {
  if (await agentTeamsEnabled(await User.findOrFail(config.userId))) {
    await config.load('teams', (query) => query.orderBy('id', 'asc'))
    // Among the roles already loaded: a row just created has no `headRoleId` to preload from.
    const head = config.roles.find((role) => role.id === config.headRoleId)
    config.$setRelated('headRole', head ?? null)
  } else {
    config.$setRelated('teams', [])
    config.$setRelated('headRole', null)
  }
}

/**
 * The configuration's current state: with a project's context (`projectContext`), ready to render
 * or to store on a generation.
 */
export async function sharedInputs(config: AgentConfig): Promise<SharedInputs> {
  await config.load('readyRules', (query) => query.orderBy('id', 'asc'))
  await config.load('rules', (query) => query.orderBy('position', 'asc').orderBy('id', 'asc'))
  await config.load('roles', (query) => query.orderBy('id', 'asc'))
  await config.load('tools', (query) => query.orderBy('id', 'asc'))
  await config.load('workflows', (query) => query.orderBy('id', 'asc'))
  await loadOrganisation(config)
  const teams = config.teams.flatMap((row) => {
    const parsed = teamSchema.safeParse(row.toTeam(config.roles))
    return parsed.success ? [parsed.data] : []
  })
  const tools = config.tools.map((tool) => tool.toTool())
  // The kind too: the owner may give a tool of their own the same slug.
  const githubCli = tools.some(
    (tool) => tool.kind === ToolKind.Cli && tool.slug === GITHUB_CLI_TOOL.slug,
  )
  const ready = heldReadyRules(config.readyRules)
  const ciWorkflow = ready.some(
    ({ slot, rule }) => slot === 'git.ci-workflow' && rule === 'github-actions',
  )
  const apiUrl = githubCli || ciWorkflow ? publicApiUrl() : undefined
  const workflows = config.workflows.filter((item) => workflowProblems(item).length === 0)
  return {
    ready,
    rules: config.rules.map(({ section, text }) => ({ section, text })),
    notes: config.notes,
    targets: [...config.targets],
    roles: config.roles.map((role) => role.toRole()),
    tools,
    ...(apiUrl ? { apiUrl } : {}),
    ...(workflows.length > 0 ? { workflows: workflows.map((item) => item.toWorkflow()) } : {}),
    ...(teams.length > 0 ? { teams } : {}),
    ...(config.headRole ? { head: config.headRole.slug } : {}),
  }
}

/** The repository's checks as the inputs' ready-made rules state them. */
export function inputsChecks(inputs: Pick<StoredAgentConfigInputs, 'ready'>) {
  return repositoryChecks({ packs: RULE_PACKS, ready: inputs.ready ?? [] })
}

/** Renders inputs with the current catalog, every rule pack of it. */
export function render(inputs: StoredAgentConfigInputs): AgentContextOutput {
  return renderAgentContext({
    project: inputs.project,
    packs: RULE_PACKS,
    ready: inputs.ready ?? [],
    rules: inputs.rules,
    notes: inputs.notes,
    targets: inputs.targets,
    roles: inputs.roles ?? [],
    tools: inputs.tools ?? [],
    ...(inputs.apiUrl === undefined ? {} : { apiUrl: inputs.apiUrl }),
    workflows: inputs.workflows ?? [],
    teams: inputs.teams ?? [],
    ...(inputs.head === undefined ? {} : { head: inputs.head }),
  })
}

/** The skills that fit the inputs: their ready-made rules and the kinds of the project's diagrams. */
/** The skills that fit the rules held; with `computed`, from computed affinities too (`matchSkills`). */
export function suggestSkills(
  inputs: StoredAgentConfigInputs,
  skills: readonly Skill[],
  computed?: ComputedAffinities,
): SkillSuggestions {
  const diagramKinds = inputs.project.architectures.flatMap((architecture) =>
    architecture.diagrams.map((diagram) => diagram.kind),
  )
  return matchSkills(
    {
      packs: RULE_PACKS,
      ready: inputs.ready ?? [],
      targets: inputs.targets,
      diagramKinds,
      ...(computed ? { computed } : {}),
    },
    skills,
  )
}

/**
 * Compares the current state with the latest generation by rendering both with the current
 * catalog. `null` when nothing was generated yet.
 */
export function computeImpact(
  config: AgentConfig,
  inputs: AgentConfigInputs,
  latest: AgentConfigGeneration | null,
): AgentConfigImpact | null {
  if (!latest) return null
  const before = render(latest.inputs)
  const after = render(inputs)
  const files = compareFiles(before.files, after.files, sectionOrder(RULE_PACKS))

  return {
    stale:
      config.revision > latest.revision ||
      latest.catalogVersion !== CATALOG_VERSION ||
      files.length > 0,
    changedSlots: changedSlots(before, after),
    files,
  }
}

function changedSlots(before: AgentContextOutput, after: AgentContextOutput): string[] {
  const group = (output: AgentContextOutput) => {
    const texts = new Map<string, string[]>()
    for (const fragment of output.fragments) {
      texts.set(fragment.slot, [...(texts.get(fragment.slot) ?? []), fragment.text])
    }
    return texts
  }
  const old = group(before)
  const now = group(after)
  const slots = [...new Set([...old.keys(), ...now.keys()])]
  return slots.filter(
    (slot) => (old.get(slot) ?? []).join('\n') !== (now.get(slot) ?? []).join('\n'),
  )
}

function compareFiles(
  before: AgentContextFile[],
  after: AgentContextFile[],
  sections: string[],
): AgentConfigImpact['files'] {
  const changes: AgentConfigImpact['files'] = []
  for (const file of after) {
    const old = before.find((item) => item.path === file.path)
    if (!old) {
      changes.push({ path: file.path, sections: [], change: FileChange.Added })
    } else if (old.content !== file.content) {
      changes.push({
        path: file.path,
        sections: changedSections(old.content, file.content, sections),
        change: FileChange.Modified,
      })
    }
  }
  for (const file of before) {
    if (!after.some((item) => item.path === file.path)) {
      changes.push({ path: file.path, sections: [], change: FileChange.Removed })
    }
  }
  return changes
}

/** The sections, in render order, whose body differs between two renders of a file. */
function changedSections(before: string, after: string, sections: string[]): string[] {
  const old = splitSections(before, sections)
  const now = splitSections(after, sections)
  return sections.filter((section) => old.get(section) !== now.get(section))
}

/**
 * Cuts a rendered block into its `## <section>` parts. Only known section headings count, and
 * nothing after `Project notes` (the owner's Markdown, which may hold headings of its own).
 */
function splitSections(content: string, sections: string[]): Map<string, string> {
  const parts = new Map<string, string>()
  let current: string | null = null
  for (const line of content.split('\n')) {
    if (line === MANAGED_BLOCK_BEGIN || line === MANAGED_BLOCK_END) continue
    const heading = line.startsWith('## ') ? line.slice(3) : null
    if (
      heading !== null &&
      current !== Section.ProjectNotes &&
      sections.includes(heading) &&
      !parts.has(heading)
    ) {
      current = heading
      parts.set(current, '')
      continue
    }
    if (current !== null) parts.set(current, `${parts.get(current)}${line}\n`)
  }
  return parts
}

/** The ready-made roles that share tags with the rules a configuration holds, with their skills. */
export async function suggestConfigRoles(
  config: AgentConfig,
  skills: readonly Skill[],
): Promise<RoleSuggestion[]> {
  await config.load('readyRules')
  const ready = heldReadyRules(config.readyRules)
  return suggestRoles(heldTopics({ packs: RULE_PACKS, ready }), skills, config.targets)
}
