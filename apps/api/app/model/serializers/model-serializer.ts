import type ModelElement from '#app/model/models/model-element'
import type ModelRelation from '#app/model/models/model-relation'
import type {
  ModelElementOutput,
  ModelElementRefOutput,
  ModelRelationOutput,
  ModelSheetRelationOutput,
} from '#app/model/validators/model-output'

export function serializeModelElement(element: ModelElement): ModelElementOutput {
  return {
    id: element.id,
    projectId: element.projectId,
    key: element.key,
    kind: element.kind,
    parentId: element.parentId,
    label: element.label,
    description: element.description,
    technology: element.technology,
    external: element.external,
    shape: element.shape,
    status: element.status,
    owner: element.owner,
    tags: element.tags,
    links: element.links,
    revision: element.revision,
    createdAt: element.createdAt.toISO() ?? '',
    updatedAt: element.updatedAt.toISO() ?? '',
  }
}

export function serializeModelRelation(relation: ModelRelation): ModelRelationOutput {
  return {
    id: relation.id,
    projectId: relation.projectId,
    fromId: relation.fromId,
    toId: relation.toId,
    label: relation.label,
    technology: relation.technology,
    interaction: relation.interaction,
    createdAt: relation.createdAt.toISO() ?? '',
    updatedAt: relation.updatedAt.toISO() ?? '',
  }
}

export function serializeModelElementRef(element: ModelElement): ModelElementRefOutput {
  return { id: element.id, key: element.key, label: element.label, kind: element.kind }
}

/**
 * The relations of `element` in both directions, each with the element at its other end (found
 * in `byId`, the project's elements; a relation's ends are always there, by the foreign keys).
 */
export function serializeSheetRelations(
  element: ModelElement,
  relations: readonly ModelRelation[],
  byId: ReadonlyMap<number, ModelElement>,
): { outgoing: ModelSheetRelationOutput[]; incoming: ModelSheetRelationOutput[] } {
  const withOther = (relation: ModelRelation, otherId: number) => {
    const other = byId.get(otherId)
    return other
      ? [{ ...serializeModelRelation(relation), other: serializeModelElementRef(other) }]
      : []
  }
  return {
    outgoing: relations
      .filter((relation) => relation.fromId === element.id)
      .flatMap((relation) => withOther(relation, relation.toId)),
    incoming: relations
      .filter((relation) => relation.toId === element.id)
      .flatMap((relation) => withOther(relation, relation.fromId)),
  }
}
