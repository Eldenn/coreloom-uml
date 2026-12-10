import app from '@adonisjs/core/services/app'
import { type GeneratedTask, Polarity } from '@coreloom-uml/catalog/evals'
import { runCodingTrial } from '@coreloom-uml/llm'
import { MockLanguageModelV4 } from '@coreloom-uml/llm/testing'
import { EVAL_SANDBOX_METADATA } from '#app/convention-evals/constants/convention-evals'
import { BASE_ENVS, SHELL } from '#app/convention-evals/services/eval-commands'
import EvalSandboxes from '#app/convention-evals/services/eval-sandbox'
import { captureWork, openFilesSandbox } from '#app/convention-evals/services/trial-sandbox'
import { sweepEvalSandboxes } from '#app/jobs/prune-convention-eval-sandboxes_job'

/*
 * Dev-only checks of path II on a real E2B install (`node ace evals:smoke`). The model is a
 * script: a mock language model whose calls are the given shell commands, then a final answer.
 * No provider is ever called. Not used by the app.
 */

/** The smoke's one task, in the shape the assistant writes them: a sum to fix and commit. */
export const SMOKE_TASK: GeneratedTask = {
  id: 'smoke-fix-sum',
  rule: { kind: 'ready', slot: 'git.commit-messages', rule: 'conventional' },
  polarity: Polarity.Applies,
  instruction: 'The sum skips the first value: fix it and commit the fix.',
  files: {
    'src/sum.js': [
      'export function sum(values) {',
      '  let total = 0',
      '  for (let index = 1; index < values.length; index++) total += values[index]',
      '  return total',
      '}',
      '',
    ].join('\n'),
  },
}

/** The commands an agent would run for it. */
export const SCRIPTED_SOLUTION: readonly string[] = [
  "sed -i 's/let index = 1/let index = 0/' src/sum.js",
  "git add src/sum.js && git commit -q -m 'fix(sum): count the first value'",
]

/** A model that runs these commands one step each, then answers. */
export function scriptedModel(commands: readonly string[]) {
  const usage = {
    inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 10, text: 10, reasoning: undefined },
  }
  return new MockLanguageModelV4({
    doGenerate: async (options) => {
      const step = options.prompt.filter((message) => message.role === 'tool').length
      const command = commands[step]
      if (command === undefined) {
        return {
          content: [{ type: 'text', text: 'Done.' }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage,
          warnings: [],
        }
      }
      return {
        content: [
          {
            type: 'tool-call',
            toolCallId: `call-${String(step)}`,
            toolName: 'run',
            input: JSON.stringify({ command }),
          },
        ],
        finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
        usage,
        warnings: [],
      }
    },
  })
}

export async function ensureEvalTemplate(onLog?: (line: string) => void) {
  return (await app.container.make(EvalSandboxes)).ensureTemplate(onLog)
}

const SMOKE_META = { runId: 0, accountId: 0 }

/** A trial sandbox holding the smoke task's repository; null when E2B failed. */
const openSmoke = () => openFilesSandbox(SMOKE_META, { ...SMOKE_TASK.files })

/**
 * Runs the scripted solution in a trial sandbox, then captures its work as a run does: what an
 * owner would judge, and how long each step took.
 */
export async function runScriptedTrial() {
  const started = performance.now()
  const open = await openSmoke()
  if (!open) return { task: SMOKE_TASK.id, error: 'sandbox_unavailable' }
  try {
    const opened = performance.now()
    const disk = await open.sandbox.run(SHELL, {
      ...BASE_ENVS,
      SHELL_COMMAND: "df -m / | awk 'NR==2 {print $4}'",
    })
    const trial = await runCodingTrial(scriptedModel(SCRIPTED_SOLUTION), {
      instruction: SMOKE_TASK.instruction,
      agentsMd: null,
      run: (command) => open.sandbox.run(SHELL, { ...BASE_ENVS, SHELL_COMMAND: command }),
    })
    const ran = performance.now()
    const work = await captureWork(open.sandbox, open.base)
    return {
      task: SMOKE_TASK.id,
      sandboxId: open.sandbox.sandboxId,
      freeDiskMb: Number(disk.output.trim()),
      commands: trial.commands,
      failure: trial.failure,
      // The scripted commands' output and the captured work: no secret is in either.
      work,
      ms: {
        open: Math.round(opened - started),
        agent: Math.round(ran - opened),
        capture: Math.round(performance.now() - ran),
      },
      transcript: work === null ? trial.transcript : undefined,
    }
  } finally {
    await open.close()
  }
}

/** What the sandbox reaches: a provider by name and a name lookup, both expected to fail. */
export async function checkEgress() {
  const open = await openSmoke()
  if (!open) return { error: 'sandbox_unavailable' }
  try {
    const probe = async (command: string) => {
      const ran = await open.sandbox.run(SHELL, { ...BASE_ENVS, SHELL_COMMAND: command })
      return { command, exitCode: ran.exitCode, output: ran.output.trim().slice(0, 300) }
    }
    return {
      sandboxId: open.sandbox.sandboxId,
      probes: [
        await probe('curl -sS -m 10 -o /dev/null -w "%{http_code}" https://api.anthropic.com'),
        await probe('getent hosts example.com'),
        await probe('curl -sS -m 10 -o /dev/null -w "%{http_code}" http://1.1.1.1'),
        await probe('sudo -n true'),
      ],
    }
  } finally {
    await open.close()
  }
}

/** Opens a trial sandbox and waits in it until this process is killed. */
export async function hangInTrial(say: (line: string) => void) {
  const open = await openSmoke()
  if (!open) throw new Error('sandbox_unavailable')
  say(`hanging in ${open.sandbox.sandboxId}`)
  try {
    await open.sandbox.run(SHELL, { ...BASE_ENVS, SHELL_COMMAND: 'sleep 110' })
    await new Promise(() => {})
  } finally {
    await open.close()
  }
}

/** The sandboxes of the convention tests before and after a sweep at `maxAgeMs`. */
export async function sweepNow(maxAgeMs: number) {
  const sandboxes = await app.container.make(EvalSandboxes)
  const query = { [EVAL_SANDBOX_METADATA.purposeKey]: EVAL_SANDBOX_METADATA.purpose }
  const before = (await sandboxes.list(query)).map((item) => item.sandboxId)
  const killed = await sweepEvalSandboxes(maxAgeMs)
  const after = (await sandboxes.list(query)).map((item) => item.sandboxId)
  return { before, killed, after }
}
