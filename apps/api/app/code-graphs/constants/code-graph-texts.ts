import { TEXT_SUBJECT_LIMITS } from '@coreloom-uml/codemap'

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
 * owner's model on one batch, so it fits in what the proxy allows one request (Cloudflare closes
 * it at 100 s): the call itself is cut at `timeoutMs`, the rest of the request (reading the graph,
 * writing a few rows) takes well under a second.
 */
export const CODE_TEXT_LIMITS = {
  modulesPerRequest: 12,
  processesPerRequest: 25,
  /** The prompt at most, in characters: the last subjects of a batch are left out past it. */
  promptChars: 60_000,
  nameMaxLength: 80,
  sentenceMaxLength: 300,
  timeoutMs: 80_000,
  /** A process's steps sent to the model, as the subject holds them. */
  steps: TEXT_SUBJECT_LIMITS.steps,
} as const
