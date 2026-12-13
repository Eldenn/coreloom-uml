import db from '@adonisjs/lucid/services/db'
import { MODEL_SHEET_LIMITS } from '#app/model/constants/model'
import {
  serializeModelElement,
  serializeModelElementRef,
  serializeSheetRelations,
} from '#app/model/serializers/model-serializer'
import { readProjectModel } from '#app/model/services/model-rows'
import { MODEL_VIEW_ELEMENTS } from '#app/model/services/view-index'
import type {
  ModelElementSheetOutput,
  ModelViewRefOutput,
} from '#app/model/validators/model-output'
import type Project from '#app/projects/models/project'

/*
 * An element's sheet in the Model tab: the element, its parent and children, its relations in both
 * directions with the element at their other end (one snapshot of the model, whole: bounded by
 * `MODEL_LIMITS`), and the views it appears in, read from `model_view_elements` (at most
 * `MODEL_SHEET_LIMITS.appearances`). The decisions that name it come with PR 6.
 */

type AppearanceRow = {
  architecture_id: number
  architecture_title: string
  diagram_id: number
  title: string
  kind: ModelViewRefOutput['kind']
}

/** The views of the project's architectures the index says draw `elementId`, and how many. */
async function appearances(projectId: number, elementId: number) {
  const query = () =>
    db
      .from(MODEL_VIEW_ELEMENTS)
      .join('diagrams', 'diagrams.id', `${MODEL_VIEW_ELEMENTS}.diagram_id`)
      .join('architectures', 'architectures.id', 'diagrams.architecture_id')
      .where(`${MODEL_VIEW_ELEMENTS}.element_id`, elementId)
      .where('architectures.project_id', projectId)
  const rows: AppearanceRow[] = await query()
    .select(
      'architectures.id as architecture_id',
      'architectures.title as architecture_title',
      'diagrams.id as diagram_id',
      'diagrams.title as title',
      'diagrams.kind as kind',
    )
    .orderBy('architectures.id', 'asc')
    .orderBy('diagrams.position', 'asc')
    .orderBy('diagrams.id', 'asc')
    .limit(MODEL_SHEET_LIMITS.appearances)
  const counted = await query().count('* as total').first()
  return {
    appearances: rows.map((row) => ({
      architectureId: row.architecture_id,
      architectureTitle: row.architecture_title,
      diagramId: row.diagram_id,
      title: row.title,
      kind: row.kind,
    })),
    appearanceCount: Number(counted?.total ?? rows.length),
  }
}

/** The sheet of an element of an owned project's model; null when it is not the project's. */
export async function elementSheet(
  project: Project,
  elementId: number,
): Promise<ModelElementSheetOutput | null> {
  const { elements, relations } = await readProjectModel(project.id)
  const element = elements.find((candidate) => candidate.id === elementId)
  if (!element) return null
  const byId = new Map(elements.map((candidate) => [candidate.id, candidate]))
  const parent = element.parentId === null ? undefined : byId.get(element.parentId)
  return {
    modelRevision: elements.length
      ? Math.max(...elements.map((candidate) => candidate.revision))
      : null,
    element: serializeModelElement(element),
    parent: parent ? serializeModelElementRef(parent) : null,
    children: elements
      .filter((candidate) => candidate.parentId === element.id)
      .map(serializeModelElementRef),
    ...serializeSheetRelations(element, relations, byId),
    ...(await appearances(project.id, element.id)),
  }
}
