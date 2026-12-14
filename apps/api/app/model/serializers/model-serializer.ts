import type ModelElement from '#app/model/models/model-element'
import type ModelRelation from '#app/model/models/model-relation'
import type { ModelElementOutput, ModelRelationOutput } from '#app/model/validators/model-output'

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
