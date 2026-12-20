import type { FetchLike } from './api.ts'
import { projectFor } from './check-conformance.ts'
import { CliError, ExitCode } from './errors.ts'
import type { Io } from './io.ts'
import { readManifest } from './manifest.ts'
import { plural } from './map-push.ts'
import { printable } from './printable.ts'
import {
  fetchRequirementStatus,
  type RequirementStatus,
  type RequirementStatusReport,
} from './requirements-api.ts'
import { requireApiKey, resolveApiUrl } from './settings.ts'

/** The verdicts that fail a `must` requirement: `not_met` always, `partial` with `--fail-on`. */
export const REQUIREMENT_FAIL_LEVELS = ['not_met', 'partial'] as const
export type RequirementFailLevel = (typeof REQUIREMENT_FAIL_LEVELS)[number]

export type CheckRequirementsOptions = {
  cwd: string
  io: Io
  env?: NodeJS.ProcessEnv
  apiUrl?: string
  /** The project's id; else the one in `.coreloom-uml.json`, when it names a project. */
  project?: string
  /** `not_met` (default) or `partial`: the lowest verdict that fails a `must` requirement. */
  failOn?: string
  /** An `undecidable` `must` requirement fails too. */
  failOnUndecidable?: boolean
  /** A `stale` verdict of a `must` requirement fails too, whatever it says. */
  requireCurrent?: boolean
  /** Print one JSON object instead of text. */
  json?: boolean
  fetch?: FetchLike
}

/** How the gate reads the verdicts. */
export type RequirementGate = {
  failOn: RequirementFailLevel
  failOnUndecidable: boolean
  requireCurrent: boolean
}

/** Why one requirement fails the gate, or null when it does not. */
export type RequirementFailure = 'not_met' | 'partial' | 'undecidable' | 'stale'

function parseFailOn(raw: string | undefined): RequirementFailLevel {
  if (raw === undefined) return 'not_met'
  if ((REQUIREMENT_FAIL_LEVELS as readonly string[]).includes(raw)) {
    return raw as RequirementFailLevel
  }
  throw new CliError(
    `Invalid --fail-on: ${raw} (expected ${REQUIREMENT_FAIL_LEVELS.join(' or ')} with --requirements).`,
  )
}

/**
 * Whether one requirement fails the gate, and why. Only a `must` requirement with a verdict can:
 * a `should` one is listed only, one with no verdict never fails, nor one whose verdict the owner
 * dismissed (judged wrong). `done` changes nothing: only a new verdict does. Pure.
 */
export function requirementFailure(
  requirement: RequirementStatus,
  gate: RequirementGate,
): RequirementFailure | null {
  const { verdict } = requirement
  if (requirement.priority !== 'must' || !verdict || verdict.resolution === 'dismissed') {
    return null
  }
  if (verdict.verdict === 'not_met') return 'not_met'
  if (verdict.verdict === 'partial' && gate.failOn === 'partial') return 'partial'
  if (verdict.verdict === 'undecidable' && gate.failOnUndecidable) return 'undecidable'
  if (verdict.stale && gate.requireCurrent) return 'stale'
  return null
}

/** How the requirement's verdict reads in text mode. */
function verdictLabel(requirement: RequirementStatus): string {
  const { verdict } = requirement
  if (!verdict) return 'no verdict'
  const notes = [
    `commit ${printable(verdict.commit).slice(0, 12)}`,
    verdict.stale ? 'stale' : null,
    verdict.resolution === 'dismissed' ? 'dismissed by the owner' : null,
  ].filter(Boolean)
  return `${verdict.verdict.replace('_', ' ')} (${notes.join(', ')})`
}

function printReport(
  io: Io,
  report: RequirementStatusReport,
  failures: ReadonlyMap<number, RequirementFailure>,
) {
  const musts = report.requirements.filter((requirement) => requirement.priority === 'must')
  io.log(
    `Requirements of project ${report.project.id} (${plural(report.requirements.length, 'requirement')}, ${musts.length} must):`,
  )
  if (report.requirements.length === 0) io.log('  No requirement recorded.')
  for (const requirement of report.requirements) {
    const failure = failures.get(requirement.id)
    const mark = failure ? '✗' : requirement.verdict?.verdict === 'met' ? '✓' : '·'
    const why = failure === 'stale' ? ' — stale, and --require-current is set' : ''
    io.log(
      `  ${mark} ${requirement.priority.padEnd(6)} #${requirement.id} ${printable(requirement.statement)}`,
    )
    io.log(`      ${verdictLabel(requirement)}${why}`)
  }
  io.log(
    "Verdicts are the owner's model's opinion of the code at their commit, made in the app: " +
      'this check reads the latest ones and judges nothing itself.',
  )
}

/**
 * `check --requirements`: reads where the project's requirements stand (their latest stored
 * verdicts, `GET /projects/:id/requirements/status`) and fails with 6 when a `must` requirement
 * fails the gate (`requirementFailure`). Sends no code and calls no model.
 */
export async function checkRequirements(options: CheckRequirementsOptions): Promise<ExitCode> {
  const env = options.env ?? process.env
  const gate: RequirementGate = {
    failOn: parseFailOn(options.failOn),
    failOnUndecidable: options.failOnUndecidable === true,
    requireCurrent: options.requireCurrent === true,
  }
  const manifest = await readManifest(options.cwd).catch(() => null)
  const projectId = projectFor(options.project, manifest)
  const apiUrl = await resolveApiUrl(options.apiUrl, manifest?.apiUrl, env)
  const apiKey = await requireApiKey(env, apiUrl, 'read')

  const report = await fetchRequirementStatus({
    apiUrl,
    apiKey,
    projectId,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  })
  const failures = new Map<number, RequirementFailure>()
  for (const requirement of report.requirements) {
    const failure = requirementFailure(requirement, gate)
    if (failure) failures.set(requirement.id, failure)
  }
  const exitCode = failures.size > 0 ? ExitCode.RequirementsNotMet : ExitCode.Ok

  if (options.json) {
    // Ours first for the order, the report next, ours again so the API can override none of them.
    const own = {
      ok: failures.size === 0,
      exitCode,
      ...gate,
      projectId,
      failing: [...failures].map(([id, reason]) => ({ id, reason })),
    }
    options.io.log(JSON.stringify({ ...own, ...report, ...own }))
    return exitCode
  }
  printReport(options.io, report, failures)
  const noVerdict = report.requirements.filter(
    (requirement) => requirement.priority === 'must' && !requirement.verdict,
  ).length
  const unjudged = noVerdict > 0 ? ` ${plural(noVerdict, 'must requirement')} with no verdict.` : ''
  options.io.log(
    failures.size > 0
      ? `Failed: ${plural(failures.size, 'must requirement')} ${failures.size === 1 ? 'fails' : 'fail'} the check.${unjudged}`
      : `Passed: no must requirement fails the check.${unjudged}`,
  )
  return exitCode
}
