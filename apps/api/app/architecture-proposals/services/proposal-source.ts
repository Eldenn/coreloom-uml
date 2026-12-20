import { secretLikeInput } from '@coreloom-uml/uml'
import { PROPOSAL_LIMITS } from '#app/architecture-proposals/constants/proposal'

/*
 * What a source says about itself besides its batch: the Git branch and commit the agent worked
 * on (from the MCP tool, so a stranger's text) or the code map's. They are shown to the owner and
 * stored, so they are checked at the one door, `createProposal`: refused, never cut.
 */

/** A full or abbreviated Git commit id. */
const COMMIT_SHA = /^[0-9a-f]{7,64}$/

/** What `git check-ref-format` refuses in a branch name, and what a review card must not show. */
const REF_FORBIDDEN = /[~^:?*[\\]|\.\.|@\{|\/\/|\/\.|\.lock(?:\/|$)/
const DISPLAY_FORBIDDEN = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

/** A space or a C0 or C1 control character (U+0000-U+0020, U+007F-U+009F). */
function hasControlOrSpace(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) return true
  }
  return false
}

/** A problem of the source, never repeating its value. */
export type SourceProblem = { code: 'invalid_source'; message: string; index?: undefined }

function branchProblem(branch: string): string | null {
  if (!branch.length || branch.length > PROPOSAL_LIMITS.branch)
    return `branch: a branch name holds 1 to ${PROPOSAL_LIMITS.branch} characters.`
  if (
    hasControlOrSpace(branch) ||
    REF_FORBIDDEN.test(branch) ||
    DISPLAY_FORBIDDEN.test(branch) ||
    LONE_SURROGATE.test(branch) ||
    branch === '@' ||
    /^[-/.]/.test(branch) ||
    /[/.]$/.test(branch)
  )
    return 'branch: not a Git branch name (as `git check-ref-format --branch` reads it).'
  return null
}

/**
 * The problems of a source's branch and commit: a value that looks like a secret first (the
 * message names the field, never the value; the repository of a code proposal's map is read
 * too), then their shape.
 */
export function sourceProblems(source: {
  branch?: string | null
  commitSha?: string | null
  repositoryUrl?: string | null
}): SourceProblem[] {
  const fields = { branch: source.branch ?? null, commitSha: source.commitSha ?? null }
  const secret = secretLikeInput({ ...fields, repositoryUrl: source.repositoryUrl ?? null })
  if (secret) return [{ code: 'invalid_source', message: secret.message }]
  const problems: SourceProblem[] = []
  const branch = fields.branch === null ? null : branchProblem(fields.branch)
  if (branch) problems.push({ code: 'invalid_source', message: branch })
  if (fields.commitSha !== null && !COMMIT_SHA.test(fields.commitSha))
    problems.push({
      code: 'invalid_source',
      message: 'commitSha: a Git commit id, 7 to 64 lowercase hexadecimal characters.',
    })
  return problems
}

/** `text` cut to at most `max` code points, never inside a surrogate pair. */
export function cutCodePoints(text: string, max: number): string {
  const points = Array.from(text)
  return points.length <= max ? text : points.slice(0, max).join('')
}
