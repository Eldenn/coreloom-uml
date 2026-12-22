import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AgentConfig from '#app/agent-configs/models/agent-config'
import { deleteCodeMapFiles } from '#app/code-maps/services/code-map-storage'
import { deleteCodeMapRows } from '#app/code-maps/services/code-map-writes'
import { deleteProjectAgentKeys } from '#app/github/services/github-agent-keys'
import Project from '#app/projects/models/project'
import {
  killReviewSandboxes,
  reviewSandboxesOf,
} from '#app/requirement-verdicts/services/requirement-review-session'
import { lockProjectVerdicts } from '#app/requirement-verdicts/services/requirement-verdicts'
import type User from '#app/users/models/user'

/** The fields of a project a route or an accepted assistant action writes. */
export type ProjectFields = { name: string; description?: string | null }

/** Creates a project of `user`: the one code path of `POST /projects` and `create_project`. */
export function createProject(
  user: User,
  { name, description }: ProjectFields,
  client?: TransactionClientContract,
) {
  return Project.create({ userId: user.id, name, description: description ?? null }, { client })
}

/**
 * Changes an owned project (the caller found it with `findOwnedProject`); omitted fields are
 * left as is. The one code path of `PATCH /projects/:id` and `rename_project`.
 */
export async function updateProject(
  project: Project,
  fields: Partial<ProjectFields>,
  client?: TransactionClientContract,
) {
  if (client) project.useTransaction(client)
  if (fields.name !== undefined) project.name = fields.name
  if (fields.description !== undefined) project.description = fields.description
  await project.save()
  return project
}

/**
 * Deletes an owned project: its architectures go with it (cascade), and with them their diagrams
 * and share links; its code maps and the files generated for it too, and its requirement review
 * sessions, whose sandboxes are killed after the commit, and the GitHub keys made for it. Its agent
 * conventions stay. The one code path of `DELETE /projects/:id` and `delete_project`. It answers the deletion of the code maps' files,
 * which the cascade cannot reach and nothing can roll back: run it once the row is gone for good
 * (after `client` commits).
 */
export async function deleteProject(
  project: Project,
  client?: TransactionClientContract,
): Promise<() => Promise<void>> {
  const run = async (trx: TransactionClientContract) => {
    // The project's verdict lock first, as every write of its reviews and verdicts takes it: no
    // session opens, and no verdict is stored, while its rows go.
    await lockProjectVerdicts(project.id, trx)
    // The conventions before the project, as everywhere both are locked: deleting them takes the
    // same rows the other way round.
    const follows = Project.query({ client: trx }).where('id', project.id).select('agentConfigId')
    await AgentConfig.query({ client: trx }).whereIn('id', follows).forUpdate()
    const keys = await deleteCodeMapRows(trx, (query) => query.where('project_id', project.id))
    // The requirement reviews' sandboxes, as the rows the cascade deletes held them.
    const sandboxes = await reviewSandboxesOf([project.id], trx)
    await deleteProjectAgentKeys(trx, project.id)
    project.useTransaction(trx)
    await project.delete()
    return { keys, sandboxes }
  }
  const { keys, sandboxes } = client ? await run(client) : await db.transaction(run)
  return async () => {
    await deleteCodeMapFiles(keys)
    await killReviewSandboxes(sandboxes)
  }
}
