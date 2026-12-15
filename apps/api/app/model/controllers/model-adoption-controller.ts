import type { HttpContext } from '@adonisjs/core/http'
import {
  ARCHITECTURE_NOT_FOUND,
  findOwnedArchitecture,
} from '#app/architectures/services/owned-architecture'
import { invalidDiagram } from '#app/diagrams/services/diagram-content'
import { AdoptionErrorCode } from '#app/model/constants/adoption'
import {
  serializeAdoption,
  serializeAdoptionCollision,
} from '#app/model/serializers/model-adoption-serializer'
import { serializeModelElement } from '#app/model/serializers/model-serializer'
import {
  adoptionAnalysis,
  applyAdoptionItem,
  linkArchitecture,
} from '#app/model/services/model-adoption'
import { MODEL_NOT_FOUND, modelEnabled } from '#app/model/services/model-flag'
import { invalidModel, MODEL_ELEMENTS_FULL } from '#app/model/services/model-writes'
import { adoptionItemInput } from '#app/model/validators/model-adoption-input'
import type {
  AdoptionItemOutput,
  ArchitectureLinkOutput,
} from '#app/model/validators/model-adoption-output'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'

const VIEW_NOT_FOUND = { error: { message: 'View not found' } } as const

/** Refusals that depend on the state of the model or the view, not on the item itself. */
const CONFLICTS: ReadonlySet<string> = new Set([
  AdoptionErrorCode.ParentFirst,
  AdoptionErrorCode.KeyInUse,
])

/**
 * The adoption of a project's existing views into its architecture model, behind
 * `architecture-model` (404 while off), owner-scoped. The analysis writes nothing; an item writes
 * one element or one view; the link refuses an architecture that still draws an id as two things.
 */
export default class ModelAdoptionController {
  /** `GET /projects/:id/model/adoption`: `adoptionPlan` over the unlinked architectures. */
  async show({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    return response.ok(serializeAdoption(await adoptionAnalysis(project)))
  }

  /**
   * `POST /projects/:id/model/adoption/items`: one item (create, link, or rename in one view),
   * answered with what it wrote and the analysis as it reads after it.
   */
  async storeItem({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const item = await request.validateUsing(adoptionItemInput)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const result = await applyAdoptionItem(project, item)
    if (!result.ok) {
      if (result.reason === 'not_found') return response.notFound(VIEW_NOT_FOUND)
      if (result.reason === 'full') return response.conflict(MODEL_ELEMENTS_FULL)
      if (result.reason === 'invalid') {
        return response.unprocessableEntity(invalidModel(result.problems))
      }
      if (result.reason === 'invalid_view') {
        return response.unprocessableEntity(invalidDiagram(result.problems))
      }
      const body = { error: { message: result.message, code: result.code } }
      if (CONFLICTS.has(result.code)) return response.conflict(body)
      return response.unprocessableEntity(body)
    }
    const answer: AdoptionItemOutput = {
      element: result.element && serializeModelElement(result.element),
      view: result.view,
      adoption: serializeAdoption(await adoptionAnalysis(project)),
    }
    return response.ok(answer)
  }

  /**
   * `POST /architectures/:id/model-link`: links the architecture to its project's model (409 with
   * the collisions while it draws an id as different things), writes its views back and indexes
   * them.
   */
  async link({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await modelEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const architecture = await findOwnedArchitecture(params.id, user)
    if (!architecture) return response.notFound(ARCHITECTURE_NOT_FOUND)

    const result = await linkArchitecture(architecture)
    if (result.ok) {
      const answer: ArchitectureLinkOutput = {
        architectureId: architecture.id,
        modelLinked: true,
        problems: result.problems,
      }
      return response.ok(answer)
    }
    if (result.reason === 'collisions') {
      return response.conflict({
        error: {
          message: 'This architecture draws ids as different things: settle them first.',
          code: AdoptionErrorCode.Collisions,
          collisions: result.collisions.map(serializeAdoptionCollision),
        },
      })
    }
    if (result.reason === 'not_in_project') {
      return response.unprocessableEntity({
        error: {
          message: 'Only an architecture of a project links to its model.',
          code: AdoptionErrorCode.NotInProject,
        },
      })
    }
    if (result.reason === 'generated') {
      return response.unprocessableEntity({
        error: {
          message:
            'This architecture is generated from the code and replaced at each map: it is not linked to the model. Duplicate it to link a copy.',
          code: AdoptionErrorCode.Generated,
        },
      })
    }
    if (result.reason === 'invalid') {
      return response.unprocessableEntity(invalidModel(result.problems))
    }
    if (result.reason === 'full') return response.conflict(MODEL_ELEMENTS_FULL)
    return response.notFound(ARCHITECTURE_NOT_FOUND)
  }
}
