import type { HttpContext } from '@adonisjs/core/http'
import {
  serializeModelElement,
  serializeModelRelation,
} from '#app/model/serializers/model-serializer'
import { MODEL_NOT_FOUND, modelEnabled } from '#app/model/services/model-flag'
import { projectElements, projectRelations } from '#app/model/services/model-rows'
import type { ModelOutput } from '#app/model/validators/model-output'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'

/** The architecture model of a project, read whole. Behind `architecture-model` (404 while off). */
export default class ModelController {
  /**
   * `GET /projects/:id/model`: every element and relation, oldest first. Not paginated, unlike
   * other lists: the model is read whole (its tree, the views it hydrates), and is bounded instead
   * by `MODEL_LIMITS.elements` and `MODEL_LIMITS.relations` (a create past them answers 409).
   */
  async show({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const [elements, relations] = await Promise.all([
      projectElements(project.id),
      projectRelations(project.id),
    ])
    const model: ModelOutput = {
      // From the rows read, so the revision matches the elements returned.
      modelRevision: elements.length
        ? Math.max(...elements.map((element) => element.revision))
        : null,
      elements: elements.map(serializeModelElement),
      relations: relations.map(serializeModelRelation),
    }
    return response.ok(model)
  }
}
