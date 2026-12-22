import { test } from '@japa/runner'
import { AiRunOutcome, AiRunStatus } from '#app/ai-runs/constants/ai-runs'
import { unsuccessfulEnd } from '#app/ai-runs/services/review-run'
import { RequirementReviewRefusal } from '#app/requirement-verdicts/constants/requirement-reviews'

/* What a call that judged or proposed nothing means for the run of a job (`runReviewLoop`). */

const refused = (refusal: RequirementReviewRefusal) => ({ kind: 'refused' as const, refusal })

test.group('unsuccessfulEnd', () => {
  test('out_of_time and the refusals a job skips pass the item over', ({ assert }) => {
    assert.isNull(unsuccessfulEnd(refused(RequirementReviewRefusal.OutOfTime), []))
    assert.isNull(
      unsuccessfulEnd(refused(RequirementReviewRefusal.NoLinks), [
        RequirementReviewRefusal.NoLinks,
      ]),
    )
  })

  test('the cap ends done, a gone sandbox asks again, the rest fail with their reason', ({
    assert,
  }) => {
    assert.deepEqual(unsuccessfulEnd(refused(RequirementReviewRefusal.CapReached), []), {
      status: AiRunStatus.Done,
      outcome: AiRunOutcome.CapReached,
    })
    assert.equal(unsuccessfulEnd(refused(RequirementReviewRefusal.SandboxGone), []), 'sandbox_gone')
    const failures = [
      [refused(RequirementReviewRefusal.Expired), AiRunOutcome.TimeLimit],
      [refused(RequirementReviewRefusal.MapGone), AiRunOutcome.NoMap],
      [refused(RequirementReviewRefusal.NoLinks), AiRunOutcome.Error],
      [refused(RequirementReviewRefusal.ProviderChanged), AiRunOutcome.Error],
      [{ kind: 'provider_failed', reason: 'timeout' }, AiRunOutcome.ProviderFailed],
      [{ kind: 'provider_problem', problem: 'no key' }, AiRunOutcome.ProviderProblem],
      [{ kind: 'provider_not_found' }, AiRunOutcome.ProviderProblem],
    ] as const
    for (const [outcome, reason] of failures) {
      assert.deepEqual(unsuccessfulEnd(outcome, []), {
        status: AiRunStatus.Failed,
        outcome: reason,
      })
    }
  })
})
