import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { LlmCallError, proposeRequirementLinks } from '@coreloom-uml/llm'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { llmFailure, userLanguageModel } from '#app/llm/services/language-models'
import { SUBSCRIPTION_NOT_FOUND } from '#app/llm-connections/constants/llm-connections'
import { findOwnedProject, PROJECT_NOT_FOUND } from '#app/projects/services/owned-project'
import { RequirementLinkRefusal } from '#app/requirement-verdicts/constants/requirement-code-links'
import { linkCandidates, readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import {
  decideLink,
  findOwnedRequirementLink,
  linkByHand,
  projectRequirementLinks,
  REQUIREMENT_LINK_NOT_FOUND,
  removeLink,
  requirementLinks,
  serializeRequirementLink,
  storeProposedLinks,
} from '#app/requirement-verdicts/services/requirement-code-links'
import {
  REQUIREMENT_VERDICTS_NOT_FOUND,
  requirementVerdictsEnabled,
} from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import {
  createRequirementLinkInput,
  proposeRequirementLinksInput,
  updateRequirementLinkInput,
} from '#app/requirement-verdicts/validators/requirement-code-links-input'
import type {
  RequirementCodeLinkSavedOutput,
  RequirementLinkProposalOutput,
} from '#app/requirement-verdicts/validators/requirement-code-links-output'
import {
  findOwnedRequirement,
  REQUIREMENT_NOT_FOUND,
} from '#app/requirements/services/requirement-writes'

const NO_MAP = {
  error: {
    message: 'The project has no ready code map to link requirements to',
    code: RequirementLinkRefusal.NoMap,
  },
} as const
const NO_GRAPH = {
  error: {
    message: 'The code graph of the newest map could not be built',
    code: RequirementLinkRefusal.NoGraph,
  },
} as const
const NOT_A_NODE = {
  error: {
    message: 'This key names no node of the newest ready map of the project',
    code: RequirementLinkRefusal.NotANode,
  },
} as const
const FULL = {
  error: {
    message:
      'This requirement holds as many links as it may (proposed and confirmed ones count): dismiss a proposed link first',
    code: RequirementLinkRefusal.Full,
  },
} as const

/**
 * Where a project's requirements live in its code: links by code key to nodes of the code graph,
 * proposed by the owner's model from the graph's structure (never from source) and confirmed or
 * dismissed by the owner. Behind `requirement-verdicts`, `design-records` and `code-maps` (404
 * while any is off), owner-scoped (404). Nothing of a requirement, a key or the prompt is logged:
 * ids, counts and durations only.
 */
export default class RequirementCodeLinksController {
  /**
   * `GET /projects/:id/requirement-code-links`: every link of the project, with the node it names
   * read from the project's newest ready map. Session or API token with `read`. No model call.
   */
  async index({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const project = await findOwnedProject(params.id, user)
    if (!project) return response.notFound(PROJECT_NOT_FOUND)
    return response.ok(await projectRequirementLinks(project.id))
  }

  /**
   * `POST /requirements/:id/code-links/proposals`: one call of the owner's model (the provider the
   * browser keeps; its key is read by `resolveCredential` for this call only), given the
   * requirement and the candidates of the newest ready map's graph. Only keys of that map are
   * stored, as `proposed`, with the map's commit; a confirmed or dismissed link is never changed.
   * Session only. 409 without a ready map or a graph; a provider failure answers 502 `{ reason }`
   * and writes nothing.
   */
  async propose({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const requirement = await findOwnedRequirement(params.id, user)
    if (!requirement) return response.notFound(REQUIREMENT_NOT_FOUND)
    const { provider } = await request.validateUsing(proposeRequirementLinksInput)
    const latest = await latestReadyCodeMap(requirement.projectId)
    if (!latest) return response.conflict(NO_MAP)
    const read = await readLinkableMap(latest)
    if (read === 'no_graph') return response.conflict(NO_GRAPH)
    const candidates = await linkCandidates(requirement.projectId, read.nodes)

    const built = await userLanguageModel(provider, user)
    if ('problem' in built)
      return response.unprocessableEntity({ error: { message: built.problem } })
    if ('notFound' in built) return response.notFound(SUBSCRIPTION_NOT_FOUND)
    const log = {
      requirementId: requirement.id,
      codeMapId: latest.id,
      kind: provider.kind,
      model: provider.model,
    }
    if ('reason' in built) {
      logger.warn({ ...log, reason: built.reason }, 'requirement links proposal failed')
      return response.badGateway(llmFailure(built.reason))
    }

    const started = performance.now()
    try {
      const result = await proposeRequirementLinks(built.model, {
        requirement: {
          statement: requirement.statement,
          measure: requirement.measure,
          category: requirement.category,
          priority: requirement.priority,
        },
        candidates,
      })
      // The candidates are nodes of the map; checked again so that nothing else is ever stored.
      const keys = result.keys.filter((key) => read.nodes.has(key))
      const proposed = await storeProposedLinks(requirement, keys, {
        commit: latest.commitSha,
        provider,
      })
      const sent = candidates.length - result.omitted
      logger.info(
        {
          ...log,
          durationMs: Math.round(performance.now() - started),
          candidates: sent,
          omitted: result.omitted,
          answered: result.keys.length,
          dropped: result.dropped + result.keys.length - keys.length,
          proposed,
        },
        'requirement links proposal',
      )
      const answer: RequirementLinkProposalOutput = {
        codeMapId: latest.id,
        links: await requirementLinks(requirement.id, read.nodes),
        proposed,
        dropped: result.dropped + result.keys.length - keys.length,
        omitted: result.omitted,
        candidates: sent,
      }
      return response.ok(answer)
    } catch (error) {
      if (!(error instanceof LlmCallError)) throw error
      const durationMs = Math.round(performance.now() - started)
      logger.warn({ ...log, durationMs, reason: error.reason }, 'requirement links proposal failed')
      return response.badGateway(llmFailure(error.reason))
    }
  }

  /**
   * `POST /requirements/:id/code-links`: the owner links a node of the newest ready map by hand
   * (`confirmed`, `origin = owner`). 422 when the key names no node of that map, 409 without a map
   * or when the requirement is full. Session only.
   */
  async store({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const requirement = await findOwnedRequirement(params.id, user)
    if (!requirement) return response.notFound(REQUIREMENT_NOT_FOUND)
    const { codeKey } = await request.validateUsing(createRequirementLinkInput)
    const latest = await latestReadyCodeMap(requirement.projectId)
    if (!latest) return response.conflict(NO_MAP)
    const read = await readLinkableMap(latest)
    if (read === 'no_graph') return response.conflict(NO_GRAPH)
    const node = read.nodes.get(codeKey)
    if (!node) return response.unprocessableEntity(NOT_A_NODE)

    const saved = await linkByHand(requirement, codeKey)
    if (saved === 'full') return response.conflict(FULL)
    const answer: RequirementCodeLinkSavedOutput = {
      link: serializeRequirementLink(saved.link, node),
    }
    return saved.created ? response.created(answer) : response.ok(answer)
  }

  /** `PATCH /requirement-code-links/:id`: the owner confirms or dismisses a link. Session only. */
  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const link = await findOwnedRequirementLink(params.id, user)
    if (!link) return response.notFound(REQUIREMENT_LINK_NOT_FOUND)
    const { state } = await request.validateUsing(updateRequirementLinkInput)

    const saved = await decideLink(link, state)
    if (saved === 'gone') return response.notFound(REQUIREMENT_LINK_NOT_FOUND)
    if (saved === 'full') return response.conflict(FULL)
    const answer: RequirementCodeLinkSavedOutput = { link: serializeRequirementLink(saved) }
    return response.ok(answer)
  }

  /** `DELETE /requirement-code-links/:id`. Session only. */
  async destroy({ params, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await requirementVerdictsEnabled(user)))
      return response.notFound(REQUIREMENT_VERDICTS_NOT_FOUND)
    const link = await findOwnedRequirementLink(params.id, user)
    if (!link) return response.notFound(REQUIREMENT_LINK_NOT_FOUND)
    await removeLink(link)
    return response.noContent()
  }
}
