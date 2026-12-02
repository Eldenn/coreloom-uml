import redis from '@adonisjs/redis/services/main'
import { Verdict } from '@coreloom-uml/catalog/evals'
import { z } from 'zod'
import { ProofProblem, type TaskProof } from '#app/convention-evals/services/task-proof'

/** How long a conversation's proofs stay readable after the last one was written. */
export const PROOF_TTL_MS = 6 * 60 * 60 * 1000

const verdict = z.enum(Object.values(Verdict))
const gradeSchema = z.object({ verdict, reason: z.string() })
const gradesSchema = z.object({ success: gradeSchema, compliance: gradeSchema }).nullable()
export const taskProofSchema = z.object({
  holds: z.boolean(),
  untouched: verdict.nullable(),
  reference: gradesSchema,
  violation: gradesSchema,
  problem: z.enum(Object.values(ProofProblem)).nullable(),
})

/** One hash per conversation: a task's fingerprint to its proof. */
export function proofKey(conversationId: number): string {
  return `convention-proofs:${String(conversationId)}`
}

/** Keeps a task's proof in its conversation, and the conversation's proofs another `PROOF_TTL_MS`. */
export async function recordProof(
  conversationId: number,
  fingerprint: string,
  proof: TaskProof,
): Promise<void> {
  const key = proofKey(conversationId)
  await redis
    .multi()
    .hset(key, fingerprint, JSON.stringify(proof))
    .pexpire(key, PROOF_TTL_MS)
    .exec()
}

/** The proof of the task with this fingerprint in the conversation; null when none, expired or unreadable. */
export async function readProof(
  conversationId: number,
  fingerprint: string,
): Promise<TaskProof | null> {
  const stored = await redis.hget(proofKey(conversationId), fingerprint)
  if (!stored) return null
  try {
    const parsed = taskProofSchema.safeParse(JSON.parse(stored))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
