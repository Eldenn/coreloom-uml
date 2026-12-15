import type { HttpContext } from '@adonisjs/core/http'
import { serializeModelRelation } from '#app/model/serializers/model-serializer'
import { MODEL_NOT_FOUND, modelEnabled } from '#app/model/services/model-flag'
import {
  createRelation,
  invalidModel,
  MODEL_RELATION_NOT_FOUND,
  MODEL_RELATIONS_FULL,
} from '#app/model/services/model-writes'
import {
  answerRefusedRewrite,
  deleteRelationEverywhere,
  relationImpact,
  updateRelationEverywhere,
} from '#app/model/services/view-rewrites'
import { createRelationInput, updateRelationInput } from '#app/model/validators/model-input'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'

/**
 * The relations of a project's architecture model. Owner-scoped, behind `architecture-model` (404
 * while off); both ends must be elements of the same project (422 otherwise). A deletion, or a new
 * label, is written into every linked view that draws the relation (`view-rewrites.ts`).
 */
export default class ModelRelationsController {
  /** `POST /projects/:id/model/relations` */
  async store({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const fields = await request.validateUsing(createRelationInput)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const result = await createRelation(project, fields)
    if (!result.ok) {
      if (result.reason === 'invalid') {
        return response.unprocessableEntity(invalidModel(result.problems))
      }
      if (result.reason === 'full') return response.conflict(MODEL_RELATIONS_FULL)
      return response.notFound(PROJECT_NOT_FOUND)
    }
    return response.created({ relation: serializeModelRelation(result.value) })
  }

  /**
   * `PATCH /projects/:id/model/relations/:relationId`: its label, technology or interaction. A new
   * label relabels it in the views that draw it; answers them with their new versions.
   */
  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const changes = await request.validateUsing(updateRelationInput)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const result = await updateRelationEverywhere(project, params.relationId, changes)
    if (result.ok) {
      return response.ok({ relation: serializeModelRelation(result.value), views: result.views })
    }
    return answerRefusedRewrite(response, result, MODEL_RELATION_NOT_FOUND)
  }

  /**
   * `DELETE /projects/:id/model/relations/:relationId`: removed from the views that draw it too;
   * answers them with their new versions.
   */
  async destroy({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const result = await deleteRelationEverywhere(project, params.relationId)
    if (result.ok) return response.ok({ views: result.views })
    return answerRefusedRewrite(response, result, MODEL_RELATION_NOT_FOUND)
  }

  /** `GET /projects/:id/model/relations/:relationId/impact`: the views that draw it. */
  async impact({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const impact = await relationImpact(project, params.relationId)
    if (!impact) return response.notFound(MODEL_RELATION_NOT_FOUND)
    return response.ok(impact)
  }
}
