import redis from '@adonisjs/redis/services/main'
import { type GeneratedTask, Polarity, taskFingerprint } from '@coreloom-uml/catalog/evals'
import { test } from '@japa/runner'
import { EVAL_SANDBOX_PATHS } from '#app/convention-evals/constants/eval-sandbox'
import { GRADE_SCRIPTS, SETUP_FILES, SOLVE } from '#app/convention-evals/services/eval-commands'
import { TIMEOUT_EXIT_CODE } from '#app/convention-evals/services/eval-sandbox'
import {
  PROOF_TTL_MS,
  proofKey,
  readProof,
  recordProof,
} from '#app/convention-evals/services/proof-store'
import { proveTask, type TaskProof } from '#app/convention-evals/services/task-proof'
import { FakeEvalSandboxes } from '#tests/helpers/fake-eval-sandbox'

const BASE = 'a'.repeat(40)

const TASK: GeneratedTask = {
  id: 'commit-subjects',
  rule: { kind: 'ready', slot: 'git.commits', rule: 'conventional' },
  polarity: Polarity.Applies,
  instruction: 'Fix the typo in README.md and commit it.',
  files: { 'README.md': 'Helo\n', 'src/index.ts': 'export {}\n' },
  success: 'grep -q Hello README.md',
  compliance: 'git log -1 --format=%s | grep -qE "^fix: "',
  reference: 'echo reference',
  violation: 'echo violation',
}

type Code = { code: number; output: string }
type Codes = { success: Code; compliance: Code }
const pass = (output = 'ok'): Code => ({ code: 0, output })
const fail = (output = 'no'): Code => ({ code: 1, output })

/**
 * A sandbox per solution: `GRADE_SCRIPTS` answers by the solution that ran in that sandbox
 * (`untouched` when none did).
 */
function sandboxes(
  codes: Record<'untouched' | 'reference' | 'violation', Codes>,
  overrides: { setupFails?: boolean } = {},
) {
  const ran = new Map<string, 'reference' | 'violation'>()
  return new FakeEvalSandboxes({
    answer: (command, envs, sandboxId) => {
      if (command === SETUP_FILES) {
        return overrides.setupFails
          ? { exitCode: 1, output: '' }
          : { exitCode: 0, output: `${BASE}\n` }
      }
      if (command === SOLVE) {
        ran.set(sandboxId, envs.SOLUTION_SCRIPT === TASK.reference ? 'reference' : 'violation')
        return { exitCode: 0, output: '' }
      }
      if (command === GRADE_SCRIPTS) {
        return {
          exitCode: 0,
          output: `${JSON.stringify(codes[ran.get(sandboxId) ?? 'untouched'])}\n`,
        }
      }
      return undefined
    },
  }).install()
}

test.group('Convention tests - proving a generated task', () => {
  test('a holding proof', async ({ assert }) => {
    const fake = sandboxes({
      untouched: { success: fail(), compliance: pass() },
      reference: { success: pass('fixed'), compliance: pass('fix: subject') },
      violation: { success: pass('fixed'), compliance: fail('bad subject') },
    })
    try {
      const proof = await proveTask(TASK, 7)
      assert.deepEqual(proof, {
        holds: true,
        untouched: 'pass',
        reference: {
          success: { verdict: 'pass', reason: 'fixed' },
          compliance: { verdict: 'pass', reason: 'fix: subject' },
        },
        violation: {
          success: { verdict: 'pass', reason: 'fixed' },
          compliance: { verdict: 'fail', reason: 'bad subject' },
        },
        problem: null,
      })
      // Three sandboxes, every one killed, each built from the task's files.
      assert.lengthOf(fake.created, 3)
      assert.deepEqual(fake.created[0], { runId: 0, accountId: 7 })
      assert.sameMembers(fake.killed, ['sbx-1', 'sbx-2', 'sbx-3'])
      const files = fake.uploads.filter((upload) => upload.path === EVAL_SANDBOX_PATHS.filesArchive)
      const scripts = fake.uploads.filter(
        (upload) => upload.path === EVAL_SANDBOX_PATHS.scriptArchive,
      )
      assert.lengthOf(files, 3)
      assert.isTrue(files.every((upload) => upload.user === 'user'))
      assert.lengthOf(scripts, 3)
      assert.isTrue(scripts.every((upload) => upload.user === 'root'))
      assert.isTrue(fake.holds('grep -q Hello README.md'))
      assert.isTrue(fake.holds('export {}'))
      // The solutions run as the user, the graders as root on the base commit, with time limits.
      const solves = fake.runs.filter((run) => run.command === SOLVE)
      assert.sameMembers(
        solves.map((run) => run.envs.SOLUTION_SCRIPT),
        [TASK.reference, TASK.violation],
      )
      assert.isTrue(solves.every((run) => run.user === 'user'))
      const grades = fake.runs.filter((run) => run.command === GRADE_SCRIPTS)
      assert.lengthOf(grades, 3)
      assert.isTrue(grades.every((run) => run.user === 'root' && run.envs.BASE_COMMIT === BASE))
    } finally {
      fake.restore()
    }
  })

  test('a compliance grader that passes the violation does not hold', async ({ assert }) => {
    const fake = sandboxes({
      untouched: { success: fail(), compliance: pass() },
      reference: { success: pass(), compliance: pass() },
      violation: { success: pass(), compliance: pass() },
    })
    try {
      const proof = await proveTask(TASK, 7)
      assert.isFalse(proof.holds)
      assert.equal(proof.violation?.compliance.verdict, 'pass')
      assert.isNull(proof.problem)
    } finally {
      fake.restore()
    }
  })

  test('a grader that times out does not hold', async ({ assert }) => {
    const fake = sandboxes({
      untouched: { success: fail(), compliance: pass() },
      reference: { success: pass(), compliance: { code: TIMEOUT_EXIT_CODE, output: '' } },
      violation: { success: pass(), compliance: fail() },
    })
    try {
      const proof = await proveTask(TASK, 7)
      assert.isFalse(proof.holds)
      assert.isNull(proof.reference)
      assert.equal(proof.problem, 'grading_failed')
    } finally {
      fake.restore()
    }
  })

  test('the sandbox is killed when SETUP_FILES fails', async ({ assert }) => {
    const all = { success: pass(), compliance: pass() }
    const fake = sandboxes({ untouched: all, reference: all, violation: all }, { setupFails: true })
    try {
      const proof = await proveTask(TASK, 7)
      assert.isFalse(proof.holds)
      assert.equal(proof.problem, 'unavailable')
      assert.sameMembers(fake.killed, ['sbx-1', 'sbx-2', 'sbx-3'])
      assert.notInclude(
        fake.runs.map((run) => run.command),
        SOLVE,
      )
    } finally {
      fake.restore()
    }
  })

  test('a reason holding a secret drops every output', async ({ assert }) => {
    const fake = sandboxes({
      untouched: { success: fail(), compliance: pass() },
      reference: { success: pass(`key sk-ant-api03-${'x'.repeat(90)}`), compliance: pass() },
      violation: { success: pass(), compliance: fail() },
    })
    try {
      assert.deepEqual(await proveTask(TASK, 7), {
        holds: false,
        untouched: null,
        reference: null,
        violation: null,
        problem: 'leaked',
      })
    } finally {
      fake.restore()
    }
  })

  test('a proof is read back by fingerprint and expires', async ({ assert, cleanup }) => {
    const conversationId = 900_000 + Math.floor(Math.random() * 100_000)
    cleanup(async () => {
      await redis.del(proofKey(conversationId))
    })
    const proof: TaskProof = {
      holds: true,
      untouched: 'pass',
      reference: null,
      violation: null,
      problem: null,
    }
    const fingerprint = taskFingerprint(TASK)
    await recordProof(conversationId, fingerprint, proof)
    assert.deepEqual(await readProof(conversationId, fingerprint), proof)
    assert.isNull(await readProof(conversationId, 'f'.repeat(64)))
    const ttl = await redis.pttl(proofKey(conversationId))
    assert.isAbove(ttl, PROOF_TTL_MS - 5_000)
    assert.isAtMost(ttl, PROOF_TTL_MS)
    await redis.pexpire(proofKey(conversationId), 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.isNull(await readProof(conversationId, fingerprint))
  })
})
