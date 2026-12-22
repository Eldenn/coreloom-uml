import type { HttpContext } from '@adonisjs/core/http'
import { RequirementReviewRefusal } from '#app/requirement-verdicts/constants/requirement-reviews'

/*
 * How the routes that start a run refuse: `{ error: { message, code } }`, 422 for a cap that
 * cannot be taken, 409 for a state to resolve. What a session refuses once a run is under way is
 * never answered: the job turns it into the run's outcome.
 */

/** What a route that starts a run may refuse with. */
export type RunStartRefusal =
  | typeof RequirementReviewRefusal.NoMap
  | typeof RequirementReviewRefusal.NoRepository
  | typeof RequirementReviewRefusal.NoCommit
  | typeof RequirementReviewRefusal.CapBelowCall
  | typeof RequirementReviewRefusal.NothingToJudge
  | typeof RequirementReviewRefusal.RunInProgress
  | typeof RequirementReviewRefusal.ProposalsFull

const MESSAGES: Record<RunStartRefusal, string> = {
  no_map: 'The project has no ready code map',
  no_repository: 'The map names no GitHub repository',
  no_commit: 'The map has no commit',
  cap_below_call: 'The cap is below what one verdict may cost',
  nothing_to_judge:
    'No requirement of this project is linked to code a verdict can read: confirm a link first',
  run_in_progress: 'A run of this project is queued or running: wait for it, or cancel it',
  proposals_full: 'The project holds as many rule proposals as it may: accept or delete some first',
}

/** What the route that starts a rules run says instead, where a refusal is about a pass. */
export const RULE_RUN_MESSAGES: Partial<Record<RunStartRefusal, string>> = {
  cap_below_call: 'The cap is below what one rule pass may cost',
}

/** Answers a refusal with its status, with `messages` overriding the default ones. */
export function refuseReview(
  response: HttpContext['response'],
  code: RunStartRefusal,
  messages: Partial<Record<RunStartRefusal, string>> = {},
) {
  const body = { error: { message: messages[code] ?? MESSAGES[code], code } }
  if (code === RequirementReviewRefusal.CapBelowCall) return response.unprocessableEntity(body)
  return response.conflict(body)
}
