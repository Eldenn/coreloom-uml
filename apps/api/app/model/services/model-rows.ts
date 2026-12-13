import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import ModelElement from '#app/model/models/model-element'
import ModelRelation from '#app/model/models/model-relation'

/** The elements of a project's model, oldest first. */
export function projectElements(
  projectId: number,
  client?: TransactionClientContract,
): Promise<ModelElement[]> {
  return ModelElement.query({ client }).where('projectId', projectId).orderBy('id', 'asc')
}

/** The relations of a project's model, oldest first. */
export function projectRelations(
  projectId: number,
  client?: TransactionClientContract,
): Promise<ModelRelation[]> {
  return ModelRelation.query({ client }).where('projectId', projectId).orderBy('id', 'asc')
}
