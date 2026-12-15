import db from '@adonisjs/lucid/services/db'
import type { C4Level } from '@coreloom-uml/uml'
import Decision from '#app/decisions/models/decision'
import { reviewed } from '#app/decisions/services/agent-proposals'
import { MODEL_SHEET_LIMITS } from '#app/model/constants/model'
import type ModelElement from '#app/model/models/model-element'
import {
  serializeModelElement,
  serializeModelElementRef,
  serializeSheetRelations,
} from '#app/model/serializers/model-serializer'
import { readProjectModel } from '#app/model/services/model-rows'
import { projectModelSignals, signalSubject } from '#app/model/services/model-signals'
import { MODEL_VIEW_ELEMENTS } from '#app/model/services/view-index'
import type {
  ModelAppearanceOutput,
  ModelElementSheetOutput,
  ModelViewRefOutput,
} from '#app/model/validators/model-output'
import type Project from '#app/projects/models/project'
import { designRecordsEnabled } from '#app/requirements/services/design-records-flag'
import type User from '#app/users/models/user'

/*
 * An element's sheet in the Model tab: the element, its parent and children, its relations in both
 * directions with the element at their other end (one snapshot of the model, whole: bounded by
 * `MODEL_LIMITS`), and the views it appears in, read from `model_view_elements` (at most
 * `MODEL_SHEET_LIMITS.appearances`). With `design-records` on for the owner, the decisions that
 * name it (at most `DECISION_LIMITS.perProject`, the requirements they serve) and the design
 * review's signals about it.
 */

type AppearanceRow = {
  architecture_id: number
  architecture_title: string
  diagram_id: number
  title: string
  kind: ModelViewRefOutput['kind']
  level: string | null
  as_boundary: boolean
}

const C4_LEVELS: readonly string[] = ['context', 'container', 'component'] satisfies C4Level[]

/** A C4 view's level as stored in its content; null for another kind or a value not a level. */
const levelOf = (row: AppearanceRow): ModelAppearanceOutput['level'] =>
  row.kind === 'c4' && row.level !== null && C4_LEVELS.includes(row.level)
    ? (row.level as NonNullable<ModelAppearanceOutput['level']>)
    : null

/**
 * The views of the project's architectures the index says draw the element, and how many. A C4
 * view tells whether it draws the element as one of its boundaries (its inside), which is what a
 * drill-down opens, rather than as a box seen from outside.
 */
async function appearances(projectId: number, element: { id: number; key: string }) {
  const elementId = element.id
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
      db.raw(`diagrams.content->>'level' as level`),
      db.raw(
        `diagrams.kind = 'c4' and coalesce(diagrams.content->'boundaries' @> jsonb_build_array(jsonb_build_object('id', ?::text)), false) as as_boundary`,
        [element.key],
      ),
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
      level: levelOf(row),
      asBoundary: row.as_boundary,
    })),
    appearanceCount: Number(counted?.total ?? rows.length),
  }
}

/** The sheet of an element of an owned project's model; null when it is not the project's. */
export async function elementSheet(
  project: Project,
  elementId: number,
  owner: User,
): Promise<ModelElementSheetOutput | null> {
  const { elements, relations } = await readProjectModel(project.id)
  const element = elements.find((candidate) => candidate.id === elementId)
  if (!element) return null
  const byId = new Map(elements.map((candidate) => [candidate.id, candidate]))
  const parent = element.parentId === null ? undefined : byId.get(element.parentId)
  return {
    element: serializeModelElement(element),
    parent: parent ? serializeModelElementRef(parent) : null,
    children: elements
      .filter((candidate) => candidate.parentId === element.id)
      .map(serializeModelElementRef),
    ...serializeSheetRelations(element, relations, byId),
    ...(await appearances(project.id, element)),
    ...((await designRecordsEnabled(owner)) && (await designOf(project.id, element))),
  }
}

/**
 * What the design records say of an element: the decisions naming it (through `reviewed`), with
 * the requirements they serve, and the model's signals about it.
 */
async function designOf(
  projectId: number,
  element: Pick<ModelElement, 'id' | 'key'>,
): Promise<Pick<ModelElementSheetOutput, 'decisions' | 'signals'>> {
  const decisions = await reviewed(Decision.query().where('projectId', projectId))
    .whereHas('elements', (elements) => elements.where('model_elements.id', element.id))
    .preload('requirements', (requirements) =>
      requirements.select('id', 'statement', 'priority').orderBy('id', 'asc'),
    )
    .orderBy('id', 'asc')
  const { signals, elements } = await projectModelSignals(projectId)
  return {
    decisions: decisions.map(({ id, title, status, requirements }) => ({
      id,
      title,
      status,
      requirements: requirements.map((requirement) => ({
        id: requirement.id,
        statement: requirement.statement,
        priority: requirement.priority,
      })),
    })),
    signals: signals
      .filter((signal) => signal.keys.includes(element.key))
      .map((signal) => ({
        kind: signal.code,
        subject: signalSubject(signal, elements),
        keys: signal.keys,
      })),
  }
}
