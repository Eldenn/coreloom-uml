import db from '@adonisjs/lucid/services/db'
import {
  type ModelSignal,
  modelSignals,
  type UmlSpec,
  validateDiagram,
  viewAppearances,
} from '@coreloom-uml/uml'
import Diagram from '#app/diagrams/models/diagram'
import { hydrateStoredViews } from '#app/model/services/linked-views'
import { modelEnabled } from '#app/model/services/model-flag'
import { readProjectModel } from '#app/model/services/model-rows'
import { modelFromRows } from '#app/model/services/model-writes'
import { MODEL_VIEW_ELEMENTS } from '#app/model/services/view-index'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'

/*
 * The architecture model's signals (`modelSignals` in `packages/uml`): what the model allows but
 * is worth a look, read by the design review and an element's sheet. What the views draw comes
 * from the appearance index for the elements (`model_view_elements`, as the sheet lists them) and
 * from the linked views that draw at least one element, hydrated, for the relations (a relation
 * has no index: `viewAppearances` finds it by `(from, to, label)`). Computed on each read, never
 * stored.
 */

/** An element a signal names, as its readers show it. */
export type SignalElement = { id: number; key: string; label: string }

export type ProjectModelSignals = {
  signals: ModelSignal[]
  /** The project's elements by key. */
  elements: ReadonlyMap<string, SignalElement>
}

const NONE: ProjectModelSignals = { signals: [], elements: new Map() }

/**
 * The signals of a project's model, empty while `architecture-model` is off for its owner (the
 * caller checks `design-records`) or for a model without elements.
 */
export async function projectModelSignals(projectId: number): Promise<ProjectModelSignals> {
  const project = await Project.find(projectId)
  const owner = project && (await User.find(project.userId))
  if (!owner || !(await modelEnabled(owner))) return NONE
  const { elements, relations } = await readProjectModel(projectId)
  if (!elements.length) return NONE
  const model = modelFromRows(elements, relations)

  const rows: { diagram_id: number; element_id: number }[] = await db
    .from(MODEL_VIEW_ELEMENTS)
    .whereIn(
      'element_id',
      elements.map((element) => element.id),
    )
    .select('diagram_id', 'element_id')
  const drawn = new Set(rows.map((row) => row.element_id))
  const diagramIds = [...new Set(rows.map((row) => row.diagram_id))]
  const views = diagramIds.length
    ? await Diagram.query().whereIn('id', diagramIds).select('id', 'architectureId', 'content')
    : []
  const served = [...(await hydrateStoredViews(views)).values()].flatMap((content): UmlSpec[] => {
    const diagram = content && validateDiagram(content).diagram
    return diagram ? [diagram] : []
  })

  const signals = modelSignals(model, {
    elementKeys: new Set(
      elements.filter((element) => drawn.has(element.id)).map((element) => element.key),
    ),
    relations: viewAppearances(model, served).relations,
  })
  return {
    signals,
    elements: new Map(elements.map(({ id, key, label }) => [key, { id, key, label }] as const)),
  }
}
/** What a reader shows of a signal: its subject, with the labels of the elements it names. */
export function signalSubject(
  signal: ModelSignal,
  elements: ReadonlyMap<string, SignalElement>,
): string {
  const label = (key: string) => elements.get(key)?.label ?? key
  if (!signal.relation) return label(signal.keys[0] ?? '')
  const { fromKey, toKey, label: line } = signal.relation
  const ends = `${label(fromKey)} → ${label(toKey)}`
  return line ? `${ends}: ${line}` : ends
}
