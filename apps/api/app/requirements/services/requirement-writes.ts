import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type Project from '#app/projects/models/project'
import {
  REQUIREMENT_LIMITS,
  type RequirementCategory,
  type RequirementPriority,
} from '#app/requirements/constants/requirement'
import Requirement from '#app/requirements/models/requirement'
import { assertOwner } from '#app/shared/authorization/assert-owner'
import type User from '#app/users/models/user'

export const REQUIREMENT_NOT_FOUND = { error: { message: 'Requirement not found' } } as const
export const REQUIREMENTS_FULL = {
  error: { message: `A project holds at most ${REQUIREMENT_LIMITS.perProject} requirements.` },
} as const

export type RequirementFields = {
  category: RequirementCategory
  priority: RequirementPriority
  statement: string
  measure?: string | null
}

/** The requirement with this id if `user` owns it, else null: callers answer 404 either way. */
export async function findOwnedRequirement(id: number, user: User): Promise<Requirement | null> {
  const requirement = await Requirement.find(id)
  if (!requirement || !assertOwner(requirement, user)) return null
  return requirement
}

async function heldRequirements(
  projectId: number,
  client?: TransactionClientContract,
): Promise<number> {
  const held = await Requirement.query({ client }).where('projectId', projectId).count('* as total')
  return Number(held[0].$extras.total)
}

/** Whether the project holds as many requirements as it may. */
export async function requirementsFull(projectId: number): Promise<boolean> {
  return (await heldRequirements(projectId)) >= REQUIREMENT_LIMITS.perProject
}

/**
 * Adds requirements to an owned project in one statement and answers them in the order of
 * `fields`, or `full`, nothing written, when they would pass the project's limit (counted under
 * the project's row lock, so that two writers cannot pass it together).
 */
export async function createRequirements(
  project: Project,
  fields: readonly RequirementFields[],
  trx: TransactionClientContract,
): Promise<Requirement[] | 'full'> {
  if (fields.length === 0) return []
  await trx.from('projects').where('id', project.id).forUpdate().first()
  const held = await heldRequirements(project.id, trx)
  if (held + fields.length > REQUIREMENT_LIMITS.perProject) return 'full'
  const now = new Date()
  // Not `createMany`: it sends one INSERT per row.
  const inserted: { id: number }[] = await trx
    .insertQuery()
    .table('requirements')
    .returning('id')
    .multiInsert(
      fields.map(({ category, priority, statement, measure }) => ({
        project_id: project.id,
        user_id: project.userId,
        category,
        priority,
        statement,
        measure: measure || null,
        created_at: now,
        updated_at: now,
      })),
    )
  // The ids follow the order of the rows inserted.
  return Requirement.query({ client: trx })
    .whereIn(
      'id',
      inserted.map((row) => row.id),
    )
    .orderBy('id', 'asc')
}

/** Adds a requirement to an owned project, or answers `full` at the project's limit. */
export async function createRequirement(
  project: Project,
  fields: RequirementFields,
  client?: TransactionClientContract,
): Promise<Requirement | 'full'> {
  if (!client) return db.transaction((trx) => createRequirement(project, fields, trx))
  const created = await createRequirements(project, [fields], client)
  return created === 'full' ? 'full' : created[0]
}

/** Changes an owned requirement; omitted fields are left as is. */
export async function updateRequirement(
  requirement: Requirement,
  fields: Partial<RequirementFields>,
) {
  if (fields.category !== undefined) requirement.category = fields.category
  if (fields.priority !== undefined) requirement.priority = fields.priority
  if (fields.statement !== undefined) requirement.statement = fields.statement
  if (fields.measure !== undefined) requirement.measure = fields.measure || null
  await requirement.save()
  return requirement
}
