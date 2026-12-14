import type { HttpContext } from '@adonisjs/core/http'
import { serializeModelElement } from '#app/model/serializers/model-serializer'
import { MODEL_NOT_FOUND, modelEnabled } from '#app/model/services/model-flag'
import {
  createElement,
  deleteElement,
  invalidModel,
  MODEL_ELEMENT_NOT_FOUND,
  MODEL_ELEMENTS_FULL,
  updateElement,
} from '#app/model/services/model-writes'
import { createElementInput, updateElementInput } from '#app/model/validators/model-input'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'

/**
 * The elements of a project's architecture model. Owner-scoped, behind `architecture-model` (404
 * while off); every write goes through `model-writes.ts` and a broken rule answers 422 with the
 * model's problems.
 */
export default class ModelElementsController {
  /** `POST /projects/:id/model/elements` */
  async store({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const fields = await request.validateUsing(createElementInput)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const result = await createElement(project, fields)
    if (!result.ok) {
      if (result.reason === 'invalid') {
        return response.unprocessableEntity(invalidModel(result.problems))
      }
      if (result.reason === 'full') return response.conflict(MODEL_ELEMENTS_FULL)
      return response.notFound(PROJECT_NOT_FOUND)
    }
    return response.created({ element: serializeModelElement(result.value) })
  }

  /** `PATCH /projects/:id/model/elements/:elementId`: never the key (its own operation). */
  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const changes = await request.validateUsing(updateElementInput)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const result = await updateElement(project, params.elementId, changes)
    if (!result.ok) {
      if (result.reason === 'invalid') {
        return response.unprocessableEntity(invalidModel(result.problems))
      }
      return response.notFound(MODEL_ELEMENT_NOT_FOUND)
    }
    return response.ok({ element: serializeModelElement(result.value) })
  }

  /** `DELETE /projects/:id/model/elements/:elementId`: its relations and code links go with it. */
  async destroy({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const result = await deleteElement(project, params.elementId)
    if (!result.ok) {
      if (result.reason === 'invalid') {
        return response.unprocessableEntity(invalidModel(result.problems))
      }
      return response.notFound(MODEL_ELEMENT_NOT_FOUND)
    }
    return response.noContent()
  }
}
