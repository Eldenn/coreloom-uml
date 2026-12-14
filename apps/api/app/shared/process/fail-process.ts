import { prettyPrintError } from '@adonisjs/core'

/**
 * The failure handler of the `bin/*` entrypoints: a process that could not start or run ends with
 * a non-zero exit code, so a supervisor or a deploy check never reads it as a clean stop.
 *
 * It sets `process.exitCode` rather than calling `process.exit(1)`: Node then exits by itself once
 * the printed error is written out (writes to a pipe are asynchronous and `process.exit` can cut
 * them). The code is set before printing, so a printer that fails cannot lose it.
 */
export async function failProcess(
  error: unknown,
  print: (error: unknown) => Promise<void> = prettyPrintError,
): Promise<void> {
  process.exitCode = 1
  await print(error)
}
