import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { sourceCommit } from '#app/code-maps/services/code-source'
import type Project from '#app/projects/models/project'
import type RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import { openReview } from '#app/requirement-verdicts/services/requirement-reviews'
import type User from '#app/users/models/user'

/*
 * A review session opened as a run's job opens one, but for no run: for the tests of what a
 * session does by itself (its slot, its cap, its sandbox, the sweep). No route opens one.
 */

/** Opens a session on the project's newest ready map, or says why it was refused. */
export async function tryOpenSession(
  project: Project,
  user: User,
  provider: { kind: string; model: string },
  capUsd?: number,
) {
  const codeMap = await latestReadyCodeMap(project.id)
  if (!codeMap) throw new Error('the project has no ready map')
  const target = sourceCommit(codeMap)
  if (typeof target === 'string') throw new Error(`the map cannot be cloned: ${target}`)
  return openReview(project, codeMap, target, provider, capUsd, user)
}

export async function openSession(
  project: Project,
  user: User,
  provider: { kind: string; model: string },
  capUsd?: number,
): Promise<RequirementReview> {
  const opened = await tryOpenSession(project, user, provider, capUsd)
  if ('refused' in opened) throw new Error(`the session was refused: ${opened.refused}`)
  return opened.review
}
