import { spawn } from 'node:child_process'
import { constants } from 'node:os'
import { CliError } from './errors.ts'

export type CommandResult = {
  /** The exit code, or `null` when the command could not be started (not installed). */
  code: number | null
  stdout: string
  stderr: string
}

/** Runs a program without a shell: swapped for a double in the tests. */
export type CommandRunner = (
  command: string,
  args: readonly string[],
  options: {
    cwd: string
    env?: NodeJS.ProcessEnv
    timeoutMs?: number
    /** Written on its standard input: what must not show in the arguments. */
    input?: string
  },
) => Promise<CommandResult>

/** Longest a command may run before it is stopped. */
const DEFAULT_TIMEOUT_MS = 10 * 60_000

export const runCommand: CommandRunner = (command, args, options) =>
  new Promise((resolve) => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      windowsHide: true,
    })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk))
    const done = (code: number | null, extra = '') =>
      resolve({
        code,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8') + extra,
      })
    // A program that ends without reading its input is judged by its exit code.
    child.stdin?.on('error', () => {})
    child.stdin?.end(options.input)
    child.on('error', (error) => done(null, error.message))
    child.on('close', (code, signal) => done(code ?? (signal ? 1 : 0)))
  })

/**
 * Runs a program in this one's place: on its standard input and output, passing on the signals that
 * ask it to stop, and answering its exit code. `label` names it in an error, and `install` says what
 * to do when it is not found.
 */
export async function runAttached(options: {
  command: string
  args: readonly string[]
  env: NodeJS.ProcessEnv
  label: string
  install?: string | undefined
}): Promise<number> {
  const { command, label, install } = options
  const child = spawn(command, options.args, { env: options.env, stdio: 'inherit' })
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
  const forward = (signal: NodeJS.Signals) => child.kill(signal)
  for (const signal of signals) process.on(signal, forward)
  try {
    return await new Promise<number>((resolve, reject) => {
      child.once('error', (error: NodeJS.ErrnoException) =>
        reject(
          new CliError(
            error.code === 'ENOENT'
              ? `Could not start ${label}: ${command} was not found${install ? `. ${install}` : ''}.`
              : `Could not start ${label}: ${error.message}`,
          ),
        ),
      )
      // A program stopped by a signal exits as a shell reports it: 128 plus the signal's number.
      child.once('exit', (code, signal) =>
        resolve(code ?? 128 + (signal ? constants.signals[signal] : 0)),
      )
    })
  } finally {
    for (const signal of signals) process.off(signal, forward)
  }
}
