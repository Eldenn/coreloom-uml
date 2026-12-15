import type { HttpContext } from '@adonisjs/core/http'
import { invalidDiagram } from '#app/diagrams/services/diagram-content'
import { ModelKeyChangeErrorCode } from '#app/model/constants/model'
import { serializeModelElement } from '#app/model/serializers/model-serializer'
import { elementSheet } from '#app/model/services/element-sheet'
import { changeElementKey } from '#app/model/services/key-change'
import { MODEL_NOT_FOUND, modelEnabled } from '#app/model/services/model-flag'
import {
  createElement,
  invalidModel,
  MODEL_ELEMENT_NOT_FOUND,
  MODEL_ELEMENTS_FULL,
  updateElement,
} from '#app/model/services/model-writes'
import {
  answerRefusedRewrite,
  deleteElementEverywhere,
  elementImpact,
} from '#app/model/services/view-rewrites'
import {
  createElementInput,
  updateElementInput,
  updateElementKeyInput,
} from '#app/model/validators/model-input'
import type { ModelKeyChangeOutput, ModelKeyInUseOutput } from '#app/model/validators/model-output'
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

  /**
   * `PUT /projects/:id/model/elements/:elementId/key`: the element's new key, rewritten in one
   * transaction into every view of the project's linked architectures that names it (with their
   * code links, review findings and decision parts, `version + 1`). Answers the element and the
   * views rewritten with their new versions.
   */
  async updateKey({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const { key } = await request.validateUsing(updateElementKeyInput)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const result = await changeElementKey(project, params.elementId, key)
    if (result.ok) {
      const output: ModelKeyChangeOutput = {
        element: serializeModelElement(result.element),
        views: result.views,
      }
      return response.ok(output)
    }
    if (result.reason === 'invalid') {
      return response.unprocessableEntity(invalidModel(result.problems))
    }
    if (result.reason === 'invalid_view') {
      return response.unprocessableEntity(invalidDiagram(result.problems))
    }
    if (result.reason === 'key_in_use') {
      const conflict: ModelKeyInUseOutput = {
        error: {
          code: ModelKeyChangeErrorCode.KeyInUse,
          message: `The view "${result.view.title}" already uses ${key} for another element.`,
          diagramId: result.view.id,
        },
      }
      return response.conflict(conflict)
    }
    return response.notFound(MODEL_ELEMENT_NOT_FOUND)
  }

  /** `DELETE /projects/:id/model/elements/:elementId`: its relations and code links go with it. */
  async destroy({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const result = await deleteElementEverywhere(project, params.elementId)
    if (result.ok) return response.ok({ views: result.views })
    return answerRefusedRewrite(response, result, MODEL_ELEMENT_NOT_FOUND)
  }

  /** `GET /projects/:id/model/elements/:elementId`: the element's sheet. */
  async show({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const sheet = await elementSheet(project, params.elementId, user)
    if (!sheet) return response.notFound(MODEL_ELEMENT_NOT_FOUND)
    return response.ok(sheet)
  }

  /**
   * `GET /projects/:id/model/elements/:elementId/impact`: what deleting the element takes and
   * which views a key change rewrites, for the sheet to say before either runs.
   */
  async impact({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const impact = await elementImpact(project, params.elementId)
    if (!impact) return response.notFound(MODEL_ELEMENT_NOT_FOUND)
    return response.ok(impact)
  }
}
