import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { extractRequirements, LlmCallError } from '@coreloom-uml/llm'
import { llmFailure, userLanguageModel } from '#app/llm/services/language-models'
import { SUBSCRIPTION_NOT_FOUND } from '#app/llm-connections/constants/llm-connections'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import {
  REQUIREMENT_CATEGORY_MEANINGS,
  REQUIREMENT_LIMITS,
  REQUIREMENT_PRIORITY_MEANINGS,
} from '#app/requirements/constants/requirement'
import Requirement from '#app/requirements/models/requirement'
import {
  DESIGN_RECORDS_NOT_FOUND,
  requirementExtractionEnabled,
} from '#app/requirements/services/design-records-flag'
import { extractRequirementsInput } from '#app/requirements/validators/requirements-input'
import type { RequirementExtractionOutput } from '#app/requirements/validators/requirements-output'

const PART_OUT_OF_RANGE = {
  error: { message: 'The part must be below the number of parts.', field: 'part' },
} as const

/**
 * `POST /projects/:id/requirements/extractions`: the owner's model reads one part of a document
 * the browser read (a specification, in Markdown or from a PDF) and proposes the requirements it
 * states, behind `requirement-extraction` and `design-records` (404 while either is off). Nothing
 * is stored: the browser lists the proposals and the owner accepts each one through
 * `POST /projects/:id/requirements`, where the project's limit holds. The document, its name and
 * the proposals are never logged or traced: counts and a duration only. Session only.
 */
export default class RequirementExtractionsController {
  async store({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementExtractionEnabled(user)))
      return response.notFound(DESIGN_RECORDS_NOT_FOUND)
    const { provider, text, part, parts, documentName } =
      await request.validateUsing(extractRequirementsInput)
    if (part >= parts) return response.unprocessableEntity(PART_OUT_OF_RANGE)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)

    const built = await userLanguageModel(provider, user)
    if ('problem' in built)
      return response.unprocessableEntity({ error: { message: built.problem } })
    if ('notFound' in built) return response.notFound(SUBSCRIPTION_NOT_FOUND)
    const log = { projectId: project.id, kind: provider.kind, model: provider.model, part, parts }
    if ('reason' in built) {
      logger.warn({ ...log, reason: built.reason }, 'requirement extraction failed')
      return response.badGateway(llmFailure(built.reason))
    }

    // The whole list, which the proposals are compared with; the prompt carries what fits of it,
    // the ones that must hold first.
    const existing = await Requirement.query()
      .where('projectId', project.id)
      .orderBy('priority', 'asc')
      .orderBy('id', 'asc')
      .select('statement')
    const started = performance.now()
    try {
      const result = await extractRequirements(built.model, {
        text,
        part,
        parts,
        documentName: documentName ?? null,
        existing: existing.map((requirement) => requirement.statement),
        categories: REQUIREMENT_CATEGORY_MEANINGS,
        priorities: REQUIREMENT_PRIORITY_MEANINGS,
        limits: REQUIREMENT_LIMITS,
      })
      const { invalid, unquoted, duplicate, extra } = result.dropped
      logger.info(
        {
          ...log,
          durationMs: Math.round(performance.now() - started),
          length: text.length,
          proposals: result.proposals.length,
          invalid,
          unquoted,
          duplicate,
          extra,
        },
        'requirement extraction',
      )
      const answer: RequirementExtractionOutput = {
        proposals: result.proposals,
        dropped: invalid + unquoted + duplicate + extra,
        remaining: Math.max(0, REQUIREMENT_LIMITS.perProject - existing.length),
      }
      return response.ok(answer)
    } catch (error) {
      if (!(error instanceof LlmCallError)) throw error
      logger.warn(
        { ...log, durationMs: Math.round(performance.now() - started), reason: error.reason },
        'requirement extraction failed',
      )
      return response.badGateway(llmFailure(error.reason))
    }
  }
}
