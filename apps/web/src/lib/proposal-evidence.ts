// Where the evidence of an architecture proposal's operation (a file and a line a source named)
// opens on GitHub. A link is built only from a repository address limited to the canonical
// `https://github.com/<owner>/<name>` form, a commit and a plain relative path. That address is
// what the repository's source declared (the followed repository, or the code map's: the address
// given for a GitHub import, or what `map push` or an upload says of itself), never checked against
// GitHub; the evidence path itself stays a stranger's text.
import type { ModelChange, ModelChangeEvidence } from '@coreloom-uml/uml'

import type { ChangeEvidence } from '@/components/ui/change-proposal-card'
import type { Proposal } from '@/lib/architecture-proposals'

const COMMIT = /^[0-9a-f]{7,64}$/

/** The first seven characters of a commit, as Git shows it short; null for one not a commit. */
export function shortSha(sha: string | null): string | null {
  return sha !== null && COMMIT.test(sha) ? sha.slice(0, 7) : null
}

/** What a link to GitHub reads of the repository the project follows. */
export interface FollowedRepository {
  repositoryUrl: string
}

/** `https://github.com/<owner>/<name>`, the shape the API stores a GitHub repository in. */
const GITHUB_REPOSITORY =
  /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/

/** What an evidence's link reads of its proposal: who sent it, its map's repository, its commit. */
export type EvidenceSource = Pick<Proposal, 'origin' | 'codeMapRepositoryUrl' | 'commitSha'>

/**
 * The repository an evidence of `source` lives in. A code map's proposal names its own map's
 * repository (`codeMapRepositoryUrl`, null once the map is gone or when it holds no GitHub
 * repository): its commit is that map's, which the followed repository may not hold (a map pushed
 * from another repository, a follow changed since). A coding agent's proposal keeps the repository
 * the project follows: an agent's token says nothing of the repository it works in.
 */
export function evidenceRepository(
  source: Pick<EvidenceSource, 'origin' | 'codeMapRepositoryUrl'>,
  follow: FollowedRepository | null | undefined,
): string | null {
  if (source.origin === 'code') return source.codeMapRepositoryUrl
  return follow?.repositoryUrl ?? null
}

/**
 * Where an evidence opens on GitHub: the file at the proposal's commit, in its repository
 * (`evidenceRepository`). Built only when that repository's address has the canonical github.com
 * form (it is what the source declared, not checked against GitHub: a wrong one gives a github.com
 * link to another repository or to nothing, never to another host), the commit when it is one, and
 * the path encoded segment by segment; null without such a repository, without a commit, or for a
 * path that is not a plain relative one.
 */
export function evidenceHref(
  evidence: Pick<ModelChangeEvidence, 'path' | 'line'>,
  source: EvidenceSource,
  follow: FollowedRepository | null | undefined,
): string | null {
  const repositoryUrl = evidenceRepository(source, follow)
  if (repositoryUrl === null || !GITHUB_REPOSITORY.test(repositoryUrl)) return null
  const { commitSha } = source
  if (commitSha === null || !COMMIT.test(commitSha)) return null
  const segments = evidence.path.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return null
  const path = segments.map(encodeURIComponent).join('/')
  const line = evidence.line === undefined ? '' : `#L${String(evidence.line)}`
  return `${repositoryUrl}/blob/${commitSha}/${path}${line}`
}

/** The evidence of an operation, as the card shows it: a place, and a link when there is one. */
export function evidenceOf(
  change: ModelChange,
  source: EvidenceSource,
  follow: FollowedRepository | null | undefined,
): ChangeEvidence[] {
  return (change.evidence ?? []).map((evidence) => {
    const href = evidenceHref(evidence, source, follow)
    return {
      path: evidence.path,
      ...(evidence.line === undefined ? {} : { line: evidence.line }),
      ...(href ? { href } : {}),
    }
  })
}
