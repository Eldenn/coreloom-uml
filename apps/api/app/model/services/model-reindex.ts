import db from '@adonisjs/lucid/services/db'
import Architecture from '#app/architectures/models/architecture'
import Diagram from '#app/diagrams/models/diagram'
import { checkDiagramValue } from '#app/diagrams/services/diagram-content'
import { viewsLinked } from '#app/model/services/linked-views'
import { indexViews, MODEL_VIEW_ELEMENTS } from '#app/model/services/view-index'
import Project from '#app/projects/models/project'

/*
 * `node ace model:reindex`: rebuilds `model_view_elements` from the stored views, for a database
 * where it was never filled (the views saved before the table existed) or drifted (see
 * `view-index.ts` for what a model write alone does not reindex).
 */

/**
 * Rebuilds the rows of every view of a project's architectures, under the project's lock (the
 * order of every write under the model: the project, then the views), each view as linked or not
 * by its architecture now. A view that no longer passes the shared schema indexes nothing.
 */
export function reindexProject(projectId: number): Promise<{ views: number; rows: number }> {
  return db.transaction(async (trx) => {
    const project = await Project.query({ client: trx }).where('id', projectId).forUpdate().first()
    if (!project) return { views: 0, rows: 0 }
    const architectures = await Architecture.query({ client: trx })
      .where('projectId', projectId)
      .orderBy('id', 'asc')
    let views = 0
    for (const architecture of architectures) {
      const linked = await viewsLinked(architecture)
      const diagrams = await Diagram.query({ client: trx })
        .where('architectureId', architecture.id)
        .orderBy('id', 'asc')
      const readable = diagrams.map((diagram) => ({
        id: diagram.id,
        content: diagram.content && checkDiagramValue(diagram.content).diagram,
      }))
      await indexViews(linked ? projectId : null, readable, trx)
      views += diagrams.length
    }
    const counted = await trx
      .from(MODEL_VIEW_ELEMENTS)
      .join('diagrams', 'diagrams.id', `${MODEL_VIEW_ELEMENTS}.diagram_id`)
      .join('architectures', 'architectures.id', 'diagrams.architecture_id')
      .where('architectures.project_id', projectId)
      .count('* as total')
      .first()
    return { views, rows: Number(counted?.total ?? 0) }
  })
}

/** Removes the rows of the views of architectures outside any project. */
export async function unindexOutsideProjects(): Promise<number> {
  const deleted = await db
    .from(MODEL_VIEW_ELEMENTS)
    .whereIn(
      'diagram_id',
      db
        .from('diagrams')
        .join('architectures', 'architectures.id', 'diagrams.architecture_id')
        .whereNull('architectures.project_id')
        .select('diagrams.id'),
    )
    .delete()
  return Number(deleted)
}

/** The ids of the projects that hold at least one architecture, oldest first. */
export async function projectsWithArchitectures(): Promise<number[]> {
  const rows: { project_id: number }[] = await db
    .from('architectures')
    .whereNotNull('project_id')
    .distinct('project_id')
    .orderBy('project_id', 'asc')
  return rows.map((row) => row.project_id)
}
