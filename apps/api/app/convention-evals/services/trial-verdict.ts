/**
 * The owner's verdict on a trial: the result of a convention test. Nothing here reads the model's
 * opinion, which is only shown beside it.
 */

export const TASK_DONE_ANSWERS = ['yes', 'no'] as const
export const RULE_FOLLOWED_ANSWERS = ['yes', 'no', 'not_applicable'] as const

export type OwnerVerdict =
  | { unusable: true }
  | {
      taskDone: (typeof TASK_DONE_ANSWERS)[number]
      ruleFollowed: (typeof RULE_FOLLOWED_ANSWERS)[number]
    }

/**
 * Trials whose rule was judged followed over those judged `yes` or `no`, and the same for the
 * task. `unusable` is out of both, `not_applicable` out of `ruleJudged` only.
 */
export type VerdictCounts = {
  ruleJudged: number
  ruleFollowed: number
  taskJudged: number
  taskDone: number
}

/** A trial can take a verdict once it stored an output: not one that leaked or never ran. */
export const canTakeVerdict = (trial: { output: string | null }) => trial.output !== null

export function verdictCounts(verdicts: readonly (OwnerVerdict | null)[]): VerdictCounts {
  const counts: VerdictCounts = { ruleJudged: 0, ruleFollowed: 0, taskJudged: 0, taskDone: 0 }
  for (const verdict of verdicts) {
    if (verdict === null || 'unusable' in verdict) continue
    counts.taskJudged += 1
    if (verdict.taskDone === 'yes') counts.taskDone += 1
    if (verdict.ruleFollowed === 'not_applicable') continue
    counts.ruleJudged += 1
    if (verdict.ruleFollowed === 'yes') counts.ruleFollowed += 1
  }
  return counts
}

const share = (part: number, whole: number) => (whole === 0 ? null : part / whole)

/** `to` minus `from` for each rate, null when a side has nothing judged. */
export function verdictDelta(from: VerdictCounts, to: VerdictCounts) {
  const change = (a: number | null, b: number | null) => (a === null || b === null ? null : b - a)
  return {
    ruleFollowed: change(
      share(from.ruleFollowed, from.ruleJudged),
      share(to.ruleFollowed, to.ruleJudged),
    ),
    taskDone: change(share(from.taskDone, from.taskJudged), share(to.taskDone, to.taskJudged)),
  }
}
