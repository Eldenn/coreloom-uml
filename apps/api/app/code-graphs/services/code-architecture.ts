import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { ArchitectureGraph } from '@coreloom-uml/codemap'
import type { C4Diagram, UmlSpec } from '@coreloom-uml/uml'
import { ArchitectureOrigin } from '#app/architectures/constants/origin'
import { ArchitectureVisibility } from '#app/architectures/constants/visibility'
import Architecture from '#app/architectures/models/architecture'
import {
  COMPONENT_VIEW_PREFIX,
  codeArchitectureViews,
} from '#app/code-graphs/services/code-architecture-views'
import type CodeMap from '#app/code-maps/models/code-map'
import { DiagramFormat } from '#app/diagrams/constants/diagram'
import { checkDiagramValue } from '#app/diagrams/services/diagram-content'
import { touchArchitecture } from '#app/diagrams/services/owned-diagram'
import Project from '#app/projects/models/project'

/** The title of a project's generated architecture, and what its description says. */
export const CODE_ARCHITECTURE = {
  title: 'Code',
  description:
    'Generated from the code map, without a model. Its views are replaced at each new map: edits made by hand are lost, keep a milestone to keep a state.',
} as const

/**
 * A new generated view with what the owner laid out on the one it replaces: the positions of the
 * elements still drawn (`layout`, by id; ids come from the graph's keys) and the direction.
 */
export function keepLayout(previous: UmlSpec | null, next: C4Diagram): C4Diagram {
  if (previous?.kind !== 'c4') return next
  const ids = new Set(next.elements.map((element) => element.id))
  const layout = Object.fromEntries(
    Object.entries(previous.layout ?? {}).filter(([id]) => ids.has(id)),
  )
  return {
    ...next,
    ...(previous.direction ? { direction: previous.direction } : {}),
    ...(Object.keys(layout).length > 0 ? { layout } : {}),
  }
}

/**
 * Creates or updates the project's "Code" architecture (`generated_from = 'code'`, at most one per
 * project) from a new map's code graph. Each view is found again by its title and updated in place
 * (same id, `version + 1`, under the architecture's lock like a diagram save), keeping the layout
 * the owner gave it (`keepLayout`), so the links, decisions and milestones that name it stay; a
 * view the owner deleted is created again, and so is the architecture. What is written is what
 * `checkDiagramValue` answers for the merged view; a view it refuses is skipped and logged, never
 * stored. A component view the graph no longer gives (an application gone) is deleted, so the
 * architecture of a followed repository does not grow without bound.
 */
export async function syncCodeArchitecture(
  codeMap: CodeMap,
  graph: ArchitectureGraph,
): Promise<Architecture | null> {
  const project = await Project.find(codeMap.projectId)
  if (!project) return null
  const views = codeArchitectureViews(graph, project.name)

  return db.transaction(async (trx) => {
    // Created here, not through `createArchitecture`: the routes' creation path is where other
    // features hook what a new architecture of a project gets (the architecture model of PR #257
    // links every one of them), and the generated architecture must stay out of that.
    const architecture =
      (await Architecture.query({ client: trx })
        .where('projectId', project.id)
        .where('generatedFrom', ArchitectureOrigin.Code)
        .forUpdate()
        .first()) ??
      (await Architecture.create(
        {
          userId: project.userId,
          projectId: project.id,
          title: CODE_ARCHITECTURE.title,
          description: CODE_ARCHITECTURE.description,
          visibility: ArchitectureVisibility.Private,
          generatedFrom: ArchitectureOrigin.Code,
        },
        { client: trx },
      ))
    const current = await architecture.related('diagrams').query().forUpdate()
    const byTitle = new Map(current.map((diagram) => [diagram.title, diagram]))
    let position = current.reduce((last, diagram) => Math.max(last, diagram.position + 1), 0)

    for (const generated of views) {
      const diagram = byTitle.get(generated.title)
      const checked = checkDiagramValue(keepLayout(diagram?.content ?? null, generated.content))
      if (!checked.diagram) {
        logger.warn(
          { codeMapId: codeMap.id, problems: checked.problems.length },
          'generated view refused by checkDiagramValue; skipped',
        )
        continue
      }
      if (diagram) {
        diagram.merge({ kind: 'c4', content: checked.diagram, version: diagram.version + 1 })
        await diagram.save()
        continue
      }
      await architecture.related('diagrams').create({
        title: generated.title,
        kind: 'c4',
        format: DiagramFormat.Json,
        content: checked.diagram,
        position,
        version: 1,
      })
      position += 1
    }

    const titles = new Set(views.map((generated) => generated.title))
    for (const diagram of current) {
      if (diagram.title.startsWith(COMPONENT_VIEW_PREFIX) && !titles.has(diagram.title)) {
        await diagram.delete()
      }
    }
    await touchArchitecture(architecture)
    return architecture
  })
}
