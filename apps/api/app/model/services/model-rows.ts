import db from '@adonisjs/lucid/services/db'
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

/**
 * The revision of a project's model: the highest revision of its elements, `null` for a model
 * with none. Only element inserts and updates move it; a relation write or a deletion does not.
 */
export async function projectModelRevision(
  projectId: number,
  client?: TransactionClientContract,
): Promise<number | null> {
  const row = await (client ?? db)
    .from('model_elements')
    .where('project_id', projectId)
    .max('revision as revision')
    .first()
  return row?.revision === null || row?.revision === undefined ? null : Number(row.revision)
}

/**
 * The keys of the project's elements inserted or updated after `revision`, sorted. A deleted
 * element is not among them: it is simply no longer in the model.
 */
export async function keysChangedSince(
  projectId: number,
  revision: number,
  client?: TransactionClientContract,
): Promise<string[]> {
  const rows: { key: string }[] = await (client ?? db)
    .from('model_elements')
    .where('project_id', projectId)
    .where('revision', '>', revision)
    .orderBy('key', 'asc')
    .select('key')
  return rows.map((row) => row.key)
}

/** A new value of `model_revision_seq`, for one write of the model. */
export async function nextModelRevision(client: TransactionClientContract): Promise<number> {
  const result = await client.rawQuery("select nextval('model_revision_seq') as revision")
  return Number(result.rows[0].revision)
}
