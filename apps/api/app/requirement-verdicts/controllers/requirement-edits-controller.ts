import type { HttpContext } from '@adonisjs/core/http'
import { editRequirement } from '#app/requirement-verdicts/services/requirement-edits'
import { serializeRequirement } from '#app/requirements/serializers/requirement-serializer'
import {
  DESIGN_RECORDS_NOT_FOUND,
  designRecordsEnabled,
} from '#app/requirements/services/design-records-flag'
import {
  findOwnedRequirement,
  REQUIREMENT_NOT_FOUND,
} from '#app/requirements/services/requirement-writes'
import { updateRequirementInput } from '#app/requirements/validators/requirements-input'

/**
 * The change of a requirement, here and not with its other routes because it may make its verdict
 * stale and `requirements` does not import this module. Owner-scoped, behind the `design-records`
 * flag alone (404 while off), as those routes are.
 */
export default class RequirementEditsController {
  /** `PATCH /requirements/:id` */
  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await designRecordsEnabled(user))) return response.notFound(DESIGN_RECORDS_NOT_FOUND)
    const requirement = await findOwnedRequirement(params.id, user)
    if (!requirement) return response.notFound(REQUIREMENT_NOT_FOUND)

    const fields = await request.validateUsing(updateRequirementInput)
    const edited = await editRequirement(requirement, fields)
    if (edited === 'gone') return response.notFound(REQUIREMENT_NOT_FOUND)
    return response.ok({ requirement: serializeRequirement(edited) })
  }
}
