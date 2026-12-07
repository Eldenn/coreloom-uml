import { confirm, isCancel, password, select, text } from '@clack/prompts'

/** One choice of `Io.select`. */
export type Choice = { value: string; label: string; hint?: string }

/** Everything a command prints or asks: swapped for a recording double in the tests. */
export type Io = {
  /** Whether questions can be asked (a terminal on both ends). */
  readonly interactive: boolean
  log(message: string): void
  warn(message: string): void
  confirm(message: string): Promise<boolean>
  /** Asks to pick one choice; `null` when cancelled. */
  select(message: string, choices: Choice[]): Promise<string | null>
  /** Asks for a line of text; `defaultValue` when left empty, `null` when cancelled. */
  text(message: string, defaultValue?: string): Promise<string | null>
  /** Asks for a secret without echoing it. */
  secret(message: string): Promise<string>
  /** Reads standard input to its end. */
  readStdin(): Promise<string>
}

export function terminalIo(): Io {
  return {
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    log: (message) => console.log(message),
    warn: (message) => console.error(message),
    async confirm(message) {
      const answer = await confirm({ message, initialValue: false })
      return !isCancel(answer) && answer === true
    },
    async select(message, choices) {
      const answer = await select({ message, options: choices })
      return isCancel(answer) ? null : answer
    },
    async text(message, defaultValue) {
      const answer = await text({
        message,
        ...(defaultValue && { defaultValue, placeholder: defaultValue }),
      })
      return isCancel(answer) ? null : answer
    },
    async secret(message) {
      const answer = await password({ message })
      return isCancel(answer) ? '' : answer
    },
    async readStdin() {
      const chunks: Buffer[] = []
      for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk))
      return Buffer.concat(chunks).toString('utf8')
    },
  }
}
