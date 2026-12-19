import type { HttpContext } from '@adonisjs/core/http'
import {
  codeCandidates,
  codeLinkSuggestions,
  codeLinksEnabled,
  elementCodeLinks,
  setElementCodeLinks,
} from '#app/model/services/element-code-links'
import { MODEL_NOT_FOUND } from '#app/model/services/model-flag'
import { MODEL_ELEMENT_NOT_FOUND } from '#app/model/services/model-writes'
import { codeCandidatesInput, putCodeLinksInput } from '#app/model/validators/model-input'
import type { ModelCodeLinkRefusalOutput } from '#app/model/validators/model-output'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'

/**
 * Links from the elements of a project's architecture model to its code, read against the
 * project's newest ready code map. Session only, owner-scoped (another account's project or an
 * element of another project reads as 404), behind `architecture-agents`, `architecture-model`
 * and `code-maps` (404 while any is off). Every write goes through `element-code-links.ts`; no
 * model is called.
 */
export default class ModelCodeLinksController {
  /** `GET /projects/:id/model/elements/:elementId/code-links` */
  async show({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeLinksEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const links = await elementCodeLinks(project, params.elementId)
    if (!links) return response.notFound(MODEL_ELEMENT_NOT_FOUND)
    return response.ok(links)
  }

  /**
   * `PUT /projects/:id/model/elements/:elementId/code-links`: the element's whole set of patterns,
   * replaced in one transaction. A pattern refused answers 422 `{ error: { message, field } }`
   * and nothing is written.
   */
  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeLinksEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const { patterns } = await request.validateUsing(putCodeLinksInput)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const result = await setElementCodeLinks(project, params.elementId, patterns)
    if (!result.ok) {
      if (result.reason === 'invalid') {
        const refusal: ModelCodeLinkRefusalOutput = { error: result.refusal }
        return response.unprocessableEntity(refusal)
      }
      return response.notFound(MODEL_ELEMENT_NOT_FOUND)
    }
    const links = await elementCodeLinks(project, params.elementId)
    if (!links) return response.notFound(MODEL_ELEMENT_NOT_FOUND)
    return response.ok(links)
  }

  /** `GET /projects/:id/model/code-candidates?q=`: applications and domains to link, for a search. */
  async candidates({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeLinksEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const { q } = await request.validateUsing(codeCandidatesInput)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    return response.ok(await codeCandidates(project, q))
  }

  /** `GET /projects/:id/model/code-link-suggestions`: links proposed by name, for the newest map. */
  async suggestions({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeLinksEnabled(user))) return response.notFound(MODEL_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    return response.ok(await codeLinkSuggestions(project))
  }
}
