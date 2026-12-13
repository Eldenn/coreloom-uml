// What a refused write of the model says on screen: the model's problems (422), each in the
// owner's language, or the API's message otherwise.
import { MODEL_PROBLEM_CODES, type ModelProblemCode } from '@coreloom-uml/uml'

import { getErrorMessage, TuyauError } from '@/lib/client'
import type { Messages } from '@/messages'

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
  const problems = problemsOf(error, t)
  return problems.length > 0 ? problems.join(' ') : getErrorMessage(error, t.failed)
}
