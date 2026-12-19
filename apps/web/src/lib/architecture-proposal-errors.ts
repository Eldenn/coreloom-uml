// Why the proposals' routes refused a gesture, read from a Tuyau error and said in the owner's
// language. Kept apart from the hooks (`architecture-proposals.ts`), like `webhook-errors.ts`.
import { problemTexts } from '@/lib/architecture-proposals'
import { getErrorMessage, TuyauError } from '@/lib/client'
import { type ProviderCallFailure, providerCallFailure } from '@/lib/llm-provider'
import type { Messages } from '@/messages'

type ProposalText = Messages['proposals']
type ModelText = Messages['model']

/** The `code` of a refused gesture (the API's `ProposalErrorCode`). */
const ERROR_CODES = [
  'not_pending',
  'depends_on',
  'stale',
  'failed',
  'not_rejected',
  'nothing_to_edit',
  'invalid_edit',
] as const
type ProposalErrorCode = (typeof ERROR_CODES)[number]

interface RefusalBody {
  error?: {
    code?: unknown
    positions?: unknown
    failure?: unknown
    problems?: { code?: unknown; message?: unknown }[]
  }
}

const isErrorCode = (code: unknown): code is ProposalErrorCode =>
  typeof code === 'string' && (ERROR_CODES as readonly string[]).includes(code)

type Refusal = NonNullable<RefusalBody['error']>

/** "#1, #3": the operations a refused accept needs first, by their place from 1. */
function neededPositions(refusal: Refusal, t: ProposalText): string {
  const positions = Array.isArray(refusal.positions) ? (refusal.positions as unknown[]) : []
  return positions
    .filter((p): p is number => typeof p === 'number')
    .map((p) => t.position(p + 1))
    .join(', ')
}

/** Why an accept could not apply: its failure in words, or the general sentence. */
function failedLead(refusal: Refusal, t: ProposalText): string {
  const { failure } = refusal
  if (typeof failure === 'string' && Object.hasOwn(t.failures, failure))
    return t.failures[failure as keyof ProposalText['failures']]
  return t.errors.failed
}

/** What each refusal without details says. */
const PLAIN_REFUSALS = {
  not_pending: 'notPending',
  stale: 'stale',
  not_rejected: 'notRejected',
  nothing_to_edit: 'nothingToEdit',
} as const satisfies Partial<Record<ProposalErrorCode, keyof ProposalText['errors']>>

/**
 * Why the API refused a gesture, in the owner's language: an operation decided meanwhile, the
 * operations to accept first (by their place in the proposal, from 1), a target edited since the
 * sending, an operation that cannot apply (with the model's problems), texts it cannot keep; the
 * API's message for anything else.
 */
export function proposalErrorMessage(error: unknown, t: ProposalText, tm: ModelText): string {
  if (!(error instanceof TuyauError)) return getErrorMessage(error, t.errors.generic)
  if (error.status === 404) return t.errors.gone
  const refusal = (error.response as RefusalBody | undefined)?.error
  const code = refusal?.code
  if (!refusal || !isErrorCode(code)) return getErrorMessage(error, t.errors.generic)
  switch (code) {
    case 'depends_on':
      return t.errors.dependsOn(neededPositions(refusal, t))
    case 'failed':
      return [failedLead(refusal, t), ...problemTexts(refusal.problems ?? [], t, tm)].join(' ')
    case 'invalid_edit':
      return [t.errors.invalidEdit, ...problemTexts(refusal.problems ?? [], t, tm)].join(' ')
    default:
      return t.errors[PLAIN_REFUSALS[code]]
  }
}

/** The `code` of a refused "Draft the texts" (409, the API's `ProposalErrorCode`). */
export const DRAFT_ERROR_CODES = [
  'not_code',
  'not_pending',
  'nothing_to_draft',
  'code_map_gone',
] as const
export type DraftErrorCode = (typeof DRAFT_ERROR_CODES)[number]

const isDraftErrorCode = (code: unknown): code is DraftErrorCode =>
  typeof code === 'string' && (DRAFT_ERROR_CODES as readonly string[]).includes(code)

/**
 * Why "Draft the texts" failed, in the owner's language: each refusal of the proposal by its code
 * (409), a proposal gone or a provider that cannot be used here (404), and anything about the
 * provider (502 by its `reason`, 429, 422) the way every other call of the owner's model says it
 * (`describeProvider`, `useProviderFailureText`).
 */
export function draftErrorMessage(
  error: unknown,
  t: ProposalText,
  describeProvider: (failure: ProviderCallFailure) => string,
): string {
  if (error instanceof TuyauError) {
    if (error.status === 404) return t.drafts.errors.unavailable
    const code = (error.response as RefusalBody | undefined)?.error?.code
    if (error.status === 409 && isDraftErrorCode(code)) return t.drafts.errors[code]
  }
  return describeProvider(providerCallFailure(error))
}
