import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { ArchitectureDiagram } from '@coreloom-uml/llm'
import { toPlantUml } from '@coreloom-uml/uml'
import type AgentConfig from '#app/agent-configs/models/agent-config'
import { linkedProjects } from '#app/agent-configs/services/project-link'
import type { AgentDiagramOutput } from '#app/agent-configs/validators/agent-configs-output'
import Architecture from '#app/architectures/models/architecture'
import Diagram from '#app/diagrams/models/diagram'
import type Project from '#app/projects/models/project'

/**
 * The architectures a configuration reads from for these projects of its own: theirs, or, outside
 * any project, the owner's architectures that stand outside any project too.
 */
export function whereConfigArchitecture(
  query: ModelQueryBuilderContract<typeof Architecture>,
  config: AgentConfig,
  projects: readonly Project[],
) {
  return projects.length === 0
    ? query.where('userId', config.userId).whereNull('projectId')
    : query.whereIn(
        'projectId',
        projects.map((project) => project.id),
      )
}

/** The diagrams of all its projects that have content, architecture by architecture, in display order. */
async function configDiagramsQuery(config: AgentConfig) {
  const projects = await linkedProjects(config)
  // In an object: awaiting a query builder runs it.
  const query = Diagram.query()
    .whereIn(
      'architectureId',
      whereConfigArchitecture(Architecture.query().select('id'), config, projects),
    )
    .whereNotNull('content')
    .preload('architecture', (query) => query.preload('project'))
    .orderBy('architectureId', 'asc')
    .orderBy('position', 'asc')
    .orderBy('id', 'asc')
  return { query }
}

/** What the model can read from, without the content: for the owner to pick from. */
export async function listConfigDiagrams(config: AgentConfig): Promise<AgentDiagramOutput[]> {
  const { query } = await configDiagramsQuery(config)
  const diagrams = await query.select('id', 'architecture_id', 'title', 'kind', 'position')
  return diagrams.map((diagram) => ({
    id: diagram.id,
    title: diagram.title,
    kind: diagram.kind,
    architecture: diagram.architecture.title,
    project: diagram.architecture.project?.name ?? null,
  }))
}

/**
 * Its diagrams as PlantUML without their layout: the listed ones in the listed order
 * (`notFound` when one is not one of its diagrams with content), or all of them.
 */
export async function readConfigDiagrams(
  config: AgentConfig,
  ids: number[] | undefined,
): Promise<ArchitectureDiagram[] | 'notFound'> {
  const { query } = await configDiagramsQuery(config)
  if (ids) query.whereIn('id', ids)
  const found = await query
  if (ids && found.length !== ids.length) return 'notFound'
  if (ids) found.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
  return found.flatMap((diagram) =>
    diagram.content
      ? [
          {
            id: diagram.id,
            kind: diagram.kind,
            title: diagram.title,
            architecture: diagram.architecture.title,
            text: toPlantUml(diagram.content, { layout: false }),
          },
        ]
      : [],
  )
}
