import type { AgentContextModel, AgentContextProject } from '@coreloom-uml/catalog'
import type { ModelContext } from '@coreloom-uml/llm'
import { type ArchitectureModel, impliedRelations } from '@coreloom-uml/uml'
import type ModelElement from '#app/model/models/model-element'
import type ModelRelation from '#app/model/models/model-relation'
import { modelEnabled } from '#app/model/services/model-flag'
import { projectElements, projectRelations } from '#app/model/services/model-rows'
import { modelFromRows } from '#app/model/services/model-writes'
import User from '#app/users/models/user'

/*
 * What agents read of a project's architecture model outside the MCP tools: the generated
 * AGENTS.md (`agentContextModel`, through `projectContext`) and the diagram assistant's prompt
 * (`assistantModel`). Read with `architecture-model` on for the project's owner only.
 */

/** Plain code-unit order, the same in every locale: the same model renders the same bytes. */
export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const byKey = (a: { key: string }, b: { key: string }) => compareText(a.key, b.key)

/**
 * The model as AGENTS.md lists it: sorted, deprecated elements listed apart. The relations
 * between systems and containers are the stored ones and those the model implies from inner ones
 * (`impliedRelations`, as `get_model` and `read_model` show them), each `(from, to, label)` once.
 */
function contextModel(
  elements: readonly ModelElement[],
  relations: readonly ModelRelation[],
): AgentContextModel {
  const byId = new Map(elements.map((element) => [element.id, element]))
  const listed = (kind: string) =>
    elements
      .filter((element) => element.kind === kind && element.status !== 'deprecated')
      .sort(byKey)
  const boxes = new Set(
    elements
      .filter((element) => element.kind === 'system' || element.kind === 'container')
      .map((element) => element.key),
  )
  const model = modelFromRows(elements, relations)
  const between = new Map<string, { from: string; to: string; label: string }>()
  for (const { fromKey, toKey, label } of [...model.relations, ...impliedRelations(model)]) {
    if (!boxes.has(fromKey) || !boxes.has(toKey)) continue
    const id = JSON.stringify([fromKey, toKey, label])
    if (!between.has(id)) between.set(id, { from: fromKey, to: toKey, label })
  }
  return {
    systems: listed('system').map(({ key, label, external }) => ({ key, label, external })),
    containers: listed('container').map(({ key, label, technology, parentId }) => {
      const parent = parentId === null ? undefined : byId.get(parentId)
      return { key, label, technology, system: parent?.kind === 'system' ? parent.key : null }
    }),
    relations: [...between.values()].sort(
      (a, b) =>
        compareText(a.from, b.from) || compareText(a.to, b.to) || compareText(a.label, b.label),
    ),
    deprecated: elements
      .filter((element) => element.status === 'deprecated')
      .sort(byKey)
      .map(({ key, label, kind }) => ({ key, label, kind })),
  }
}

/**
 * What a project's generated agent files say of its architecture model. The key is left out when
 * there is nothing to say (no element, or `architecture-model` off for the owner), so the inputs a
 * generation stores stay what they were for a project without a model.
 */
export async function agentContextModel(
  projectId: number,
  ownerId: number,
): Promise<Pick<AgentContextProject, 'model'>> {
  if (!(await modelEnabled(await User.findOrFail(ownerId)))) return {}
  // Plain reads, never `readProjectModel`'s transaction: a generation renders inside its own, and
  // a relation whose end is gone meanwhile is left out by `contextModel`.
  const elements = await projectElements(projectId)
  const relations = await projectRelations(projectId)
  const model = contextModel(elements, relations)
  const empty = Object.values(model).every((items) => items.length === 0)
  return empty ? {} : { model }
}

/**
 * What the diagram assistant reads of the model before it draws (`modelBlock`): every element's
 * key, kind and label, sorted by key; null for a model without elements.
 */
export function assistantModel(model: ArchitectureModel): ModelContext | null {
  if (model.elements.length === 0) return null
  return {
    elements: [...model.elements].sort(byKey).map(({ key, kind, label }) => ({ key, kind, label })),
  }
}
