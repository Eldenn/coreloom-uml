import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { textSubjects } from '@coreloom-uml/codemap'
import { LlmCallError, writeCodeTexts } from '@coreloom-uml/llm'
import {
  CodeTextKind,
  CodeTextOrigin,
  CodeTextRefusal,
} from '#app/code-graphs/constants/code-graph-texts'
import { codeGraphOf } from '#app/code-graphs/services/code-graph'
import { codeGraphRoutesEnabled } from '#app/code-graphs/services/code-graph-flag'
import { storeModelTexts, textsToWrite } from '#app/code-graphs/services/code-graph-text-writes'
import {
  findOwnedCodeGraphText,
  fingerprintsOf,
  graphTexts,
  serializeCodeGraphText,
} from '#app/code-graphs/services/code-graph-texts'
import {
  CODE_MAP_NOT_READY,
  graphRefused,
  readyCodeMap,
} from '#app/code-graphs/services/ready-code-map'
import {
  updateCodeGraphTextInput,
  writeCodeGraphTextsInput,
} from '#app/code-graphs/validators/code-graph-texts-input'
import type {
  CodeGraphTextsWrittenOutput,
  CodeGraphTextUpdatedOutput,
} from '#app/code-graphs/validators/code-graph-texts-output'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { CODE_MAPS_NOT_FOUND } from '#app/code-maps/services/code-maps-flag'
import { CODE_MAP_NOT_FOUND } from '#app/code-maps/services/owned-code-map'
import { llmFailure, userLanguageModel } from '#app/llm/services/language-models'
import { SUBSCRIPTION_NOT_FOUND } from '#app/llm-connections/constants/llm-connections'

const NO_KEY = {
  error: { message: 'Name at least one module or process of the graph to write texts for' },
} as const
const NOTHING_TO_EDIT = { error: { message: 'Send a name, a sentence or both' } } as const
const EMPTY_TEXT = {
  error: { message: 'A name or a sentence needs a visible character' },
} as const
const TEXT_NOT_FOUND = { error: { message: 'Code graph text not found' } } as const

function notLatestMap(latestCodeMapId: number | null) {
  return {
    error: {
      message: 'Texts are written from the newest ready map of the project only',
      code: CodeTextRefusal.NotLatestMap,
      latestCodeMapId,
    },
  }
}

/**
 * The texts of a code graph: a name and a sentence per business module and per process, kept by
 * code key in the map's project, so that they outlive every map. Behind `code-maps` and
 * `code-graph` (404 while either is off), owner-scoped (404). Written by the owner's model from
 * the graph's structure (never source code), or by the owner, whose text the model never replaces.
 * Nothing of a text, a name or the prompt is logged: counts and durations only.
 */
export default class CodeGraphTextsController {
  /**
   * `GET /code-maps/:id/graph/texts`: the texts of this map's modules and processes, each saying
   * whether the structure it was written from changed, and the keys without one. Session or API
   * token with `read`. No model is called.
   */
  async index({ params, auth, response }: HttpContext) {
    const found = await readyCodeMap(params.id, auth.getUserOrFail())
    if (found === 'not_found') return response.notFound(CODE_MAP_NOT_FOUND)
    if (found === 'off') return response.notFound(CODE_MAPS_NOT_FOUND)
    if (found === 'not_ready') return response.conflict(CODE_MAP_NOT_READY)

    const result = await codeGraphOf(found)
    if ('failure' in result) return response.conflict(graphRefused(result.failure))
    return response.ok(await graphTexts(found.id, found.projectId, textSubjects(result.graph)))
  }

  /**
   * `POST /code-maps/:id/graph/texts`: one pass on one batch of keys, in one call of the owner's
   * model (the provider the browser keeps; its key is read by `resolveCredential` and used for
   * this call only). Writes only the keys asked whose text is missing or stale, never a text the
   * owner wrote. Session only. A provider failure answers 502 `{ reason }` and writes nothing.
   */
  async store({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const found = await readyCodeMap(params.id, user)
    if (found === 'not_found') return response.notFound(CODE_MAP_NOT_FOUND)
    if (found === 'off') return response.notFound(CODE_MAPS_NOT_FOUND)
    if (found === 'not_ready') return response.conflict(CODE_MAP_NOT_READY)
    const input = await request.validateUsing(writeCodeGraphTextsInput)
    const asked = { modules: input.modules ?? [], processes: input.processes ?? [] }
    const askedCount = asked.modules.length + asked.processes.length
    if (askedCount === 0) return response.unprocessableEntity(NO_KEY)
    const latest = await latestReadyCodeMap(found.projectId)
    if (latest?.id !== found.id) return response.conflict(notLatestMap(latest?.id ?? null))

    const result = await codeGraphOf(found)
    if ('failure' in result) return response.conflict(graphRefused(result.failure))
    const subjects = textSubjects(result.graph)
    const batch = await textsToWrite(found.projectId, subjects, asked)
    const answer = (written: CodeGraphTextsWrittenOutput['written']) => {
      const body: CodeGraphTextsWrittenOutput = {
        codeMapId: found.id,
        written,
        skipped: askedCount - written.length,
      }
      return response.ok(body)
    }
    if (batch.modules.length + batch.processes.length === 0) return answer([])

    const { provider } = input
    const built = await userLanguageModel(provider, user)
    if ('problem' in built)
      return response.unprocessableEntity({ error: { message: built.problem } })
    if ('notFound' in built) return response.notFound(SUBSCRIPTION_NOT_FOUND)
    const log = { codeMapId: found.id, kind: provider.kind, model: provider.model }
    if ('reason' in built) {
      logger.warn({ ...log, reason: built.reason }, 'code graph texts failed')
      return response.badGateway(llmFailure(built.reason))
    }

    const started = performance.now()
    try {
      const texts = await writeCodeTexts(built.model, {
        modules: batch.modules,
        processes: batch.processes,
        locale: input.locale ?? 'en',
      })
      const stored = await storeModelTexts(
        { projectId: found.projectId, userId: user.id },
        { [CodeTextKind.Module]: texts.modules, [CodeTextKind.Process]: texts.processes },
        fingerprintsOf(subjects),
        provider,
      )
      logger.info(
        {
          ...log,
          durationMs: Math.round(performance.now() - started),
          asked: askedCount,
          sent: batch.modules.length + batch.processes.length,
          written: stored.length,
          dropped: texts.dropped,
          omitted: texts.omitted,
        },
        'code graph texts',
      )
      const current = fingerprintsOf(subjects)
      return answer(
        stored.map((text) => serializeCodeGraphText(text, current[text.kind].get(text.codeKey))),
      )
    } catch (error) {
      if (!(error instanceof LlmCallError)) throw error
      const durationMs = Math.round(performance.now() - started)
      logger.warn({ ...log, durationMs, reason: error.reason }, 'code graph texts failed')
      return response.badGateway(llmFailure(error.reason))
    }
  }

  /**
   * `PATCH /code-graph-texts/:id`: the owner's own name or sentence. The text becomes the owner's
   * (`origin = owner`): no later pass of the model replaces it. Session only. The answer says
   * `stale: false`: whether its structure changed is read from a map, with `GET`.
   */
  async update({ params, request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    if (!(await codeGraphRoutesEnabled(user))) return response.notFound(CODE_MAPS_NOT_FOUND)
    const text = await findOwnedCodeGraphText(params.id, user)
    if (!text) return response.notFound(TEXT_NOT_FOUND)
    const { name, sentence } = await request.validateUsing(updateCodeGraphTextInput)
    if (name === undefined && sentence === undefined)
      return response.unprocessableEntity(NOTHING_TO_EDIT)
    if (name === '' || sentence === '') return response.unprocessableEntity(EMPTY_TEXT)

    text.merge({
      ...(name !== undefined ? { name } : {}),
      ...(sentence !== undefined ? { sentence } : {}),
      origin: CodeTextOrigin.Owner,
      providerKind: null,
      providerModel: null,
    })
    await text.save()
    const answer: CodeGraphTextUpdatedOutput = { text: serializeCodeGraphText(text) }
    return response.ok(answer)
  }
}
