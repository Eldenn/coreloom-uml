import {
  CODE_TEXT_NAME_MAX_LENGTH,
  CODE_TEXT_SENTENCE_MAX_LENGTH,
  CODE_TEXTS_PROMPT_CHARS,
  CODE_TEXTS_TIMEOUT_MS,
} from '@coreloom-uml/llm'

/** What a text of the code graph is about: a business module or a process. */
export const CodeTextKind = {
  Module: 'module',
  Process: 'process',
} as const
export type CodeTextKind = (typeof CodeTextKind)[keyof typeof CodeTextKind]
export const CODE_TEXT_KINDS = Object.values(CodeTextKind)

/** Who wrote a text: the owner's model, or the owner (whose text the model never overwrites). */
export const CodeTextOrigin = {
  Model: 'model',
  Owner: 'owner',
} as const
export type CodeTextOrigin = (typeof CodeTextOrigin)[keyof typeof CodeTextOrigin]
export const CODE_TEXT_ORIGINS = Object.values(CodeTextOrigin)

/**
 * Bounds of the code graph's texts. One `POST /code-maps/:id/graph/texts` is one call of the
 * owner's model on one batch, so that it fits in what the proxy allows one request (Cloudflare
 * closes it at 100 s): the call itself is cut at `timeoutMs` (80 s), and the rest of the request
 * (reading the stored graph, a few rows read and written) takes well under a second. The screen
 * sends the batches one after the other.
 */
export const CODE_TEXT_LIMITS = {
  modulesPerRequest: 12,
  processesPerRequest: 25,
  /** The prompt at most, in characters: the last subjects of a batch are left out past it. */
  promptChars: CODE_TEXTS_PROMPT_CHARS,
  nameMaxLength: CODE_TEXT_NAME_MAX_LENGTH,
  sentenceMaxLength: CODE_TEXT_SENTENCE_MAX_LENGTH,
  timeoutMs: CODE_TEXTS_TIMEOUT_MS,
} as const

export const CODE_TEXT_LOCALES = ['en', 'fr'] as const

/**
 * Why a pass is refused before any call. `not_latest_map`: texts belong to the project, so a pass
 * runs on its newest ready map only (a pass on an older one would write fingerprints the newest
 * reads as stale, and the next pass would pay to write them back).
 */
export const CodeTextRefusal = {
  NotLatestMap: 'not_latest_map',
} as const
export type CodeTextRefusal = (typeof CodeTextRefusal)[keyof typeof CodeTextRefusal]
