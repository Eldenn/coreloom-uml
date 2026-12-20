import { test } from '@japa/runner'
import { totalTokens } from '#app/convention-evals/services/eval-cost'
import {
  RULE_PASS_LIMITS,
  RULE_PASS_PROMPT_BOUNDS,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import {
  RULE_PASS_CALL_BOUND,
  VERDICT_CALL_BOUND,
} from '#app/requirement-verdicts/services/review-cost'

test.group('Rule pass bound', () => {
  test('one pass may use at most twice what one verdict may', ({ assert }) => {
    assert.isAtMost(totalTokens(RULE_PASS_CALL_BOUND), 2 * totalTokens(VERDICT_CALL_BOUND))
  })

  test('it counts the source budget and the output, as a verdict does', ({ assert }) => {
    assert.isAbove(RULE_PASS_CALL_BOUND.input, RULE_PASS_PROMPT_BOUNDS.sourceBytes)
    assert.equal(RULE_PASS_CALL_BOUND.output, RULE_PASS_LIMITS.outputTokens)
  })
})
