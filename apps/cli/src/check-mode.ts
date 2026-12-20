import { CliError } from './errors.ts'

/** The options of `check` that only one of its modes reads. */
const CONFORMANCE_ONLY = ['map', 'push', 'graph'] as const
const REQUIREMENTS_ONLY = ['fail-on-undecidable', 'require-current'] as const
/** What both `--requirements` and `--conformance` read, and the managed blocks' check does not. */
const SHARED = ['project', 'fail-on'] as const

/** The options `check` was given, as citty parsed them (an option left out is `undefined`). */
export type CheckArgs = Partial<
  Record<
    | 'requirements'
    | 'conformance'
    | (typeof CONFORMANCE_ONLY)[number]
    | (typeof REQUIREMENTS_ONLY)[number]
    | (typeof SHARED)[number],
    unknown
  >
>

/** Which check runs: the requirements' verdicts, the diagrams (deprecated) or the managed blocks. */
export type CheckMode = 'requirements' | 'conformance' | 'blocks'

/**
 * Which check `check` runs, or a `CliError` naming the option that does not go with it. Pure: a
 * mode never silently ignores an option given for another one.
 */
export function checkMode(args: CheckArgs): CheckMode {
  const given = (name: keyof CheckArgs) => args[name] !== undefined
  if (args.requirements && args.conformance) {
    throw new CliError('Pass either --requirements or --conformance, not both.')
  }
  if (args.requirements) {
    const stray = CONFORMANCE_ONLY.find(given)
    if (stray) throw new CliError(`--${stray} is only read with --conformance.`)
    return 'requirements'
  }
  const strayRequirements = REQUIREMENTS_ONLY.find(given)
  if (strayRequirements) {
    throw new CliError(`--${strayRequirements} is only read with --requirements.`)
  }
  if (args.conformance) return 'conformance'
  const stray = [...SHARED, ...CONFORMANCE_ONLY].find(given)
  if (stray) throw new CliError(`--${stray} is only read with --requirements or --conformance.`)
  return 'blocks'
}
