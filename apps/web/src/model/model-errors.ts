// What a refused write of the model says on screen: the model's problems (422), each in the
// owner's language, the view that blocks it (409, by its id), or the API's message otherwise.
import { MODEL_PROBLEM_CODES, type ModelProblemCode } from '@coreloom-uml/uml'

import { getErrorMessage, TuyauError } from '@/lib/client'
import { UnsavedViewsError } from '@/lib/use-diagram-autosave'
import type { Messages } from '@/messages'
import { adoptionErrorCode } from '@/model/adoption'

const isProblemCode = (code: unknown): code is ModelProblemCode =>
  typeof code === 'string' && (MODEL_PROBLEM_CODES as readonly string[]).includes(code)

/** The problems of a 422 answer of the model's routes, translated; none for another error. */
function problemsOf(error: unknown, t: Messages['model']): string[] {
  if (!(error instanceof TuyauError) || error.status !== 422) return []
  const body = error.response as { error?: { problems?: { code?: unknown }[] } } | undefined
  const codes = (body?.error?.problems ?? []).map((p) => p.code).filter(isProblemCode)
  return [...new Set(codes.map((code) => t.problems[code]))]
}

export function modelErrorMessage(error: unknown, t: Messages['model']): string {
  if (error instanceof UnsavedViewsError) return t.saveFirstFailed
  const problems = problemsOf(error, t)
  return problems.length > 0 ? problems.join(' ') : getErrorMessage(error, t.failed)
}

/**
 * What a refused adoption item or architecture link says: its adoption code in the owner's
 * language (`collisions`: the architecture still draws ids as different things), else what
 * `modelErrorMessage` says of it.
 */
export function adoptionErrorMessage(error: unknown, t: Messages['model']): string {
  const code = error instanceof TuyauError ? adoptionErrorCode(error.response) : null
  if (code === 'collisions') return t.adoption.linkRefused
  return code ? t.adoption.refusals[code] : modelErrorMessage(error, t)
}

/** A write refused because of one view (409 `in_use`, `key_in_use`): what it says, and the view. */
export interface BlockingView {
  message: string
  diagramId: number
}

/** The view a 409 of the model's routes names; null for any other error. */
export function blockingViewOf(error: unknown, t: Messages['model']): BlockingView | null {
  if (!(error instanceof TuyauError) || error.status !== 409) return null
  const body = error.response as { error?: { diagramId?: unknown } } | undefined
  const diagramId = body?.error?.diagramId
  if (typeof diagramId !== 'number') return null
  return { message: getErrorMessage(error, t.failed), diagramId }
}
