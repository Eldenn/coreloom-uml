import type { HttpContext } from '@adonisjs/core/http'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import { requirementStatus } from '#app/requirement-verdicts/services/requirement-status'
import {
  REQUIREMENT_VERDICTS_NOT_FOUND,
  requirementVerdictsEnabled,
} from '#app/requirement-verdicts/services/requirement-verdicts-flag'

/**
 * Where a project's requirements stand, for CI (`coreloom-uml check --requirements`): each one
 * with its latest stored verdict. Behind `requirement-verdicts`, `design-records` and `code-maps`
 * (404 while any is off), owner-scoped (404). Reads what is stored: no verdict is computed, no
 * model is called, nothing is written.
 */
export default class RequirementStatusController {
  /** `GET /projects/:id/requirements/status`. Session or API token with `read`. */
  async show({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    return response.ok(await requirementStatus(project.id))
  }
}
