import { type TrialGrades, Verdict } from '@coreloom-uml/catalog/evals'
import { z } from 'zod'

export const ProofProblem = {
  /** A sandbox could not be opened, set up or handed to the graders. */
  Unavailable: 'unavailable',
  /** A grader gave no verdict (a timeout, an exit code it may not answer, no answer at all). */
  GradingFailed: 'grading_failed',
  /** A reason held a secret: every output is dropped. */
  Leaked: 'leaked',
  /** The whole proof passed `PROOF_LIMITS.totalMs`: the solutions or graders must be faster. */
  TimeLimit: 'time_limit',
} as const
export type ProofProblem = (typeof ProofProblem)[keyof typeof ProofProblem]

/**
 * Whether a generated task tells its two solutions apart: the reference passes both graders, the
 * violation passes `success` and fails `compliance`. `untouched` is `compliance` on the workspace
 * as given: informational only, null when its sandbox failed, and never part of `holds` or
 * `problem`, which are about the reference and the violation alone.
 */
export type TaskProof = {
  holds: boolean
  untouched: Verdict | null
  reference: TrialGrades | null
  violation: TrialGrades | null
  problem: ProofProblem | null
}

const verdict = z.enum(Object.values(Verdict))
const gradeSchema = z.object({ verdict, reason: z.string() })
const gradesSchema = z.object({ success: gradeSchema, compliance: gradeSchema }).nullable()
/** A stored proof, read as untrusted (Redis, a row). */
export const taskProofSchema = z.object({
  holds: z.boolean(),
  untouched: verdict.nullable(),
  reference: gradesSchema,
  violation: gradesSchema,
  problem: z.enum(Object.values(ProofProblem)).nullable(),
})
