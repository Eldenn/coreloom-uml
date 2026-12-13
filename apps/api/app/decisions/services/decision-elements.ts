import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { linkedElementNamed } from '@coreloom-uml/uml'
import Architecture from '#app/architectures/models/architecture'
import type { DecisionPartRef } from '#app/decisions/constants/decision'
import Diagram from '#app/diagrams/models/diagram'
import ModelElement from '#app/model/models/model-element'
import { hydrateContent, viewsLinked } from '#app/model/services/linked-views'
import { modelEnabled } from '#app/model/services/model-flag'
import { projectElements } from '#app/model/services/model-rows'
import { modelFromRows } from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'

/*
 * The elements of its project's architecture model a decision names (`decision_elements`). They
 * are given by id with `architecture-model` on for the project's owner, and a part of a view
 * (`decision_parts`) that names exactly one linked element of its view, as the view is served,
 * is stored as that element instead: the link then survives a rename, which a line does not.
 * Every write goes through `decision-writes.ts`; this file only reads.
 */

/** A part's identity among the parts of one save or one view. */
export const partIdentity = ({ diagramId, type, label }: DecisionPartRef) =>
  JSON.stringify([diagramId, type, label])

/**
 * Why a decision of `projectId` cannot name these elements, or null: an id is not an element of
 * the project's model, or one it does not name yet (`decisionId`'s, none for a new decision) is
 * given while the architecture model is off for the project's owner. The ones it names already
 * may be sent back as they are, or fewer, whatever the flag.
 */
export async function elementsProblem(
  projectId: number,
  decisionId: number | null,
  elementIds: readonly number[],
  client?: TransactionClientContract,
): Promise<string | null> {
  if (!elementIds.length) return null
  const named: { element_id: number }[] =
    decisionId === null
      ? []
      : await (client ?? db)
          .from('decision_elements')
          .where('decision_id', decisionId)
          .select('element_id')
  const held = new Set(named.map((row) => row.element_id))
  if (elementIds.some((id) => !held.has(id))) {
    const project = await Project.find(projectId, { client })
    const owner = project && (await User.find(project.userId, { client }))
    if (!owner || !(await modelEnabled(owner)))
      return 'The architecture model is off: a decision names no new element of it.'
  }
  const found = await ModelElement.query({ client })
    .where('projectId', projectId)
    .whereIn('id', [...elementIds])
    .count('* as total')
  if (Number(found[0].$extras.total) !== new Set(elementIds).size)
    return "These are not all elements of the project's architecture model."
  return null
}

/**
 * The element each of these parts names, by `partIdentity`: an `element` part of a view of a
 * linked architecture whose line names exactly one linked element of the view as it is served
 * (hydrated with the project's model: what the owner saw when the part was named, see
 * `linkedElementNamed`). Relations, members, steps, views that are not linked and lines shared by
 * two elements name none. Reads in `client` when given (a save's transaction).
 */
export async function elementsNamedByParts(
  parts: readonly DecisionPartRef[],
  client?: TransactionClientContract,
): Promise<Map<string, number>> {
  const named = new Map<string, number>()
  const elementParts = parts.filter((part) => part.type === 'element')
  if (!elementParts.length) return named
  const diagrams = await Diagram.query({ client })
    .whereIn('id', [...new Set(elementParts.map((part) => part.diagramId))])
    .select('id', 'architectureId', 'content')
  const architectures = await Architecture.query({ client }).whereIn('id', [
    ...new Set(diagrams.map((diagram) => diagram.architectureId)),
  ])
  const linkedProject = new Map<number, number>()
  for (const architecture of architectures)
    if (architecture.projectId !== null && (await viewsLinked(architecture)))
      linkedProject.set(architecture.id, architecture.projectId)

  const models = new Map<number, Promise<Awaited<ReturnType<typeof projectModel>>>>()
  for (const diagram of diagrams) {
    const projectId = linkedProject.get(diagram.architectureId)
    if (projectId === undefined || diagram.content === null) continue
    const loaded = models.get(projectId) ?? projectModel(projectId, client)
    models.set(projectId, loaded)
    const { link, idOf } = await loaded
    const served = hydrateContent(diagram.content, link)
    for (const part of elementParts) {
      if (part.diagramId !== diagram.id) continue
      const key = linkedElementNamed(served, link.model, part.label)
      const elementId = key === null ? undefined : idOf.get(key)
      if (elementId !== undefined) named.set(partIdentity(part), elementId)
    }
  }
  return named
}

/** The project's model as hydration reads it, and its elements' ids by key. */
async function projectModel(projectId: number, client?: TransactionClientContract) {
  const elements = await projectElements(projectId, client)
  return {
    link: { projectId, model: modelFromRows(elements, []), modelRevision: null },
    idOf: new Map(elements.map((element) => [element.key, element.id])),
  }
}
