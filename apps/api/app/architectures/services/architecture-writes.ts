import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import {
  ARCHITECTURE_COPY_SUFFIX,
  ARCHITECTURE_TITLE_MAX_LENGTH,
} from '#app/architectures/constants/limits'
import { ArchitectureVisibility } from '#app/architectures/constants/visibility'
import Architecture from '#app/architectures/models/architecture'
import { DEFAULT_DIAGRAM, type DiagramKind } from '#app/diagrams/constants/diagram'
import { unlinkViews, viewsLinked } from '#app/model/services/linked-views'
import { modelEnabled } from '#app/model/services/model-flag'
import { indexViews } from '#app/model/services/view-index'
import Project from '#app/projects/models/project'
import { findOwnedProject } from '#app/projects/services/owned-project'
import type User from '#app/users/models/user'

/*
 * The writes of the architectures routes, shared with the assistant's accepted actions, which run
 * them inside their own transaction (`client`).
 */

export type CreateArchitectureFields = {
  projectId?: number | null
  title: string
  description?: string | null
  diagram?: { title?: string; kind: DiagramKind }
}

/**
 * Creates an architecture of `user` with one empty diagram (RM-11), in `projectId` when given:
 * `null` when that project is not the caller's (the route answers 404).
 */
export async function createArchitecture(
  user: User,
  { projectId, title, description, diagram }: CreateArchitectureFields,
  client?: TransactionClientContract,
): Promise<Architecture | null> {
  const project = projectId ? await findOwnedProject(projectId, user) : null
  if (projectId && !project) return null
  // Its views join the project's model from the start (an empty view links nothing yet).
  const modelLinkedAt = project && (await modelEnabled(user)) ? DateTime.now() : null

  return (client ?? db).transaction(async (trx) => {
    const created = await Architecture.create(
      {
        userId: user.id,
        projectId: project?.id ?? null,
        title,
        description: description ?? null,
        visibility: ArchitectureVisibility.Private,
        modelLinkedAt,
      },
      { client: trx },
    )
    await created.related('diagrams').create({
      title: diagram?.title ?? DEFAULT_DIAGRAM.title,
      kind: diagram?.kind ?? DEFAULT_DIAGRAM.kind,
      content: null,
      position: 0,
    })
    await created.load('diagrams')
    return created
  })
}

export type UpdateArchitectureFields = {
  projectId?: number | null
  title?: string
  description?: string | null
}

/**
 * Changes an owned architecture; omitted fields are left as is, `projectId` moves it (null takes
 * it out of its project). False when the target project is not the caller's: nothing is saved.
 * A move unlinks its views from the model (`unlinkViews`: they keep what they showed); moving one
 * into a project leaves it unlinked until it is adopted. A move makes the architecture generated
 * from the code an ordinary one (`generated_from` cleared): the owner keeps it, and the next map
 * of its first project generates a new one there.
 */
export async function updateArchitecture(
  architecture: Architecture,
  user: User,
  { projectId, title, description }: UpdateArchitectureFields,
  client?: TransactionClientContract,
): Promise<boolean> {
  const moving = projectId !== undefined && projectId !== architecture.projectId
  if (moving && projectId !== null && !(await findOwnedProject(projectId, user))) return false

  await (client ?? db).transaction(async (trx) => {
    // Read again under the lock by `unlinkViews`: the adoption may have linked it meanwhile.
    if (moving && architecture.projectId !== null) await unlinkViews(architecture, trx)
    if (moving) {
      architecture.projectId = projectId
      architecture.generatedFrom = null
    }
    if (title !== undefined) architecture.title = title
    if (description !== undefined) architecture.description = description
    architecture.useTransaction(trx)
    await architecture.save()
  })
  return true
}

/**
 * RM-19: a copy of an owned architecture (diagrams preloaded) holding the same diagrams, in the
 * same project, private, with no link and no code. A copy of a linked architecture is linked.
 */
export function duplicateArchitecture(
  source: Architecture,
  user: User,
  client?: TransactionClientContract,
): Promise<Architecture> {
  const title = `${source.title.slice(0, ARCHITECTURE_TITLE_MAX_LENGTH - ARCHITECTURE_COPY_SUFFIX.length)}${ARCHITECTURE_COPY_SUFFIX}`

  return (client ?? db).transaction(async (trx) => {
    // A linked copy's views are indexed: under the project's lock, taken first (the order of every
    // write under the model), so no element is deleted meanwhile.
    const linked = source.projectId !== null && (await viewsLinked(source, user))
    if (linked && source.projectId !== null) {
      await Project.query({ client: trx }).where('id', source.projectId).forUpdate().firstOrFail()
    }
    const created = await Architecture.create(
      {
        userId: user.id,
        projectId: source.projectId,
        title,
        description: source.description,
        visibility: ArchitectureVisibility.Private,
        modelLinkedAt: source.modelLinkedAt === null ? null : DateTime.now(),
      },
      { client: trx },
    )
    const diagrams = await created.related('diagrams').createMany(
      source.diagrams.map((diagram) => ({
        title: diagram.title,
        kind: diagram.kind,
        format: diagram.format,
        content: diagram.content,
        position: diagram.position,
      })),
    )
    if (linked && source.projectId !== null) await indexViews(source.projectId, diagrams, trx)
    await created.load('diagrams', (diagrams) => diagrams.orderBy('position', 'asc'))
    return created
  })
}

/**
 * Deletes an owned architecture: its diagrams and share link go with it. The one code path of
 * `DELETE /architectures/:id` and `delete_architecture`.
 */
export async function deleteArchitecture(
  architecture: Architecture,
  client?: TransactionClientContract,
) {
  if (client) architecture.useTransaction(client)
  await architecture.delete()
}
