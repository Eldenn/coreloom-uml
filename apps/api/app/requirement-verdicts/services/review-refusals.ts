import type { HttpContext } from '@adonisjs/core/http'
import { RequirementReviewRefusal } from '#app/requirement-verdicts/constants/requirement-reviews'

/*
 * How the review routes answer a refusal: `{ error: { message, code } }`, with a status per code:
 * a state to resolve (409), a limit (503), a request that cannot be read (422), something that is
 * not there (404).
 */

const MESSAGES: Record<RequirementReviewRefusal, string> = {
  no_map: 'The project has no ready code map',
  no_repository: 'The map names no GitHub repository',
  no_commit: 'The map has no commit',
  sandbox_unavailable: 'The repository could not be read in a sandbox at the map’s commit',
  sandbox_gone: 'The sandbox of this review is gone: reopen it',
  busy: 'Another verdict, rule pass or opening of this review is running',
  too_many_reviews:
    'This account holds as many open reviews with a sandbox as it may: end one first',
  cap_reached: 'The next call could pass the cap of this review',
  cap_below_call: 'The cap is below what one verdict may cost',
  review_full: 'This review made as many calls as it may: start another one',
  ended: 'This review is ended',
  expired: 'This review is too old: start another one',
  provider_changed: 'The provider is not the one this review was opened with: start another one',
  out_of_time: 'Too little time was left to ask the model: try again',
  map_gone: 'The map this review reads was deleted',
  no_links: 'This requirement has no confirmed link to the code of this review’s map',
  nothing_read: 'No file of this code could be read at the commit',
  module_not_found: 'This module is not a business module of this review’s map',
}

const UNAVAILABLE: ReadonlySet<RequirementReviewRefusal> = new Set([
  RequirementReviewRefusal.Unavailable,
  RequirementReviewRefusal.OutOfTime,
])
const UNPROCESSABLE: ReadonlySet<RequirementReviewRefusal> = new Set([
  RequirementReviewRefusal.NothingRead,
  RequirementReviewRefusal.CapBelowCall,
])
const NOT_FOUND: ReadonlySet<RequirementReviewRefusal> = new Set([
  RequirementReviewRefusal.ModuleNotFound,
])

/** The body of a refusal. */
export function reviewRefusal(code: RequirementReviewRefusal) {
  return { error: { message: MESSAGES[code], code } }
}

/** Answers a refusal with its status. */
export function refuseReview(response: HttpContext['response'], code: RequirementReviewRefusal) {
  if (UNAVAILABLE.has(code)) return response.serviceUnavailable(reviewRefusal(code))
  if (UNPROCESSABLE.has(code)) return response.unprocessableEntity(reviewRefusal(code))
  if (NOT_FOUND.has(code)) return response.notFound(reviewRefusal(code))
  return response.conflict(reviewRefusal(code))
}
