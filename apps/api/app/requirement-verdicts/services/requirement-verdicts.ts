import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { CodeMap as CodeMapValue } from '@coreloom-uml/codemap'
import {
  type CodingTrialUsage,
  type RequirementVerdictResult,
  type VerdictExcerpt,
  type VerdictNode,
  verdictExcerpts,
} from '@coreloom-uml/llm'
import { DateTime } from 'luxon'
import { REPOSITORY_SANDBOX } from '#app/assistant/constants/repository'
import { READ_FILE } from '#app/assistant/services/repository-commands'
import type { OpenRepositorySandbox } from '#app/assistant/services/repository-sandbox'
import { parseGithubRepository } from '#app/code-maps/services/github-repository'
import { GITHUB_SOURCE_LIMITS } from '#app/github/constants/github'
import { isRepositoryPath } from '#app/github/services/github-api'
import { findOwnedProject } from '#app/projects/services/owned-project'
import {
  REQUIREMENT_REVIEW_LIMITS,
  RequirementVerdictResolution,
} from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementReview from '#app/requirement-verdicts/models/requirement-review'
import RequirementVerdict, {
  type ReadNode,
} from '#app/requirement-verdicts/models/requirement-verdict'
import type { LinkNode } from '#app/requirement-verdicts/services/linkable-nodes'
import { usageCost } from '#app/requirement-verdicts/services/review-cost'
import type { RequirementVerdictOutput } from '#app/requirement-verdicts/validators/requirement-reviews-output'
import type User from '#app/users/models/user'

/*
 * Verdicts on requirements: what a session reads for one (`readForVerdict`, the files of the
 * confirmed nodes, with `READ_FILE` only, in the session's sandbox) and what it keeps
 * (`storeVerdict`, the only writer of `requirement_verdicts` with `markStaleVerdicts`): the
 * verdict, the cleaned comment, evidence as path and lines, the content hash of each node read.
 * The source itself lives in the request only: never a row, a log, a trace or an answer.
 */

export const REQUIREMENT_VERDICT_NOT_FOUND = {
  error: { message: 'Requirement verdict not found' },
} as const

/** Graph kinds whose path is a folder: nothing of theirs is read. */
const FOLDER_KINDS: ReadonlySet<string> = new Set(['domain', 'module'])

/** What a verdict reads: the excerpts sent, and the nodes read with their content hash. */
export type VerdictReading = { excerpts: VerdictExcerpt[]; readNodes: ReadNode[] }

/** The linked nodes that name a file of the repository, in the order of the links. */
export function readableNodes(
  linked: readonly { key: string; node: LinkNode }[],
): { key: string; node: LinkNode & { path: string } }[] {
  return linked.flatMap(({ key, node }) =>
    node.path !== undefined && !FOLDER_KINDS.has(node.kind) && isRepositoryPath(node.path)
      ? [{ key, node: node as LinkNode & { path: string } }]
      : [],
  )
}

/**
 * Reads the files of `linked` in the session's sandbox, one `READ_FILE` each, at most
 * `filesPerRequirement`, and builds the excerpts sent (`verdictExcerpts`, within
 * `bytesPerRequirement`). `gone` when the sandbox answers for none. The content hashes are the
 * stored map's (keyed per project), of the node read for each link (a process: its entry).
 */
export async function readForVerdict(
  sandbox: OpenRepositorySandbox,
  linked: readonly { key: string; node: LinkNode & { path: string } }[],
  map: CodeMapValue,
): Promise<VerdictReading | 'gone'> {
  const paths = [...new Set(linked.map(({ node }) => node.path))].slice(
    0,
    REQUIREMENT_REVIEW_LIMITS.filesPerRequirement,
  )
  const answers = await Promise.all(
    paths.map((path) =>
      sandbox.run(READ_FILE, { REPO_ROOT: REPOSITORY_SANDBOX.root, READ_PATH: path }),
    ),
  )
  if (answers.every((answer) => answer.exitCode === REPOSITORY_SANDBOX.goneExitCode)) return 'gone'
  const files = answers.flatMap((answer, index) =>
    answer.exitCode === 0 &&
    Buffer.byteLength(answer.output) <= GITHUB_SOURCE_LIMITS.fileBytes &&
    !answer.output.includes('\u0000')
      ? [{ path: paths[index] as string, text: answer.output }]
      : [],
  )
  const nodes: VerdictNode[] = linked.map(({ node }) => ({
    path: node.path,
    ...(node.line !== undefined ? { line: node.line } : {}),
  }))
  const excerpts = verdictExcerpts(files, nodes, {
    maxBytes: REQUIREMENT_REVIEW_LIMITS.bytesPerRequirement,
    maxFiles: REQUIREMENT_REVIEW_LIMITS.filesPerRequirement,
  })
  const sent = new Set(excerpts.map((excerpt) => excerpt.path))
  const hashes = new Map(map.nodes.map((node) => [node.key, node.contentHash ?? null]))
  const readNodes = new Map<string, string | null>()
  for (const { key, node } of linked) {
    if (!sent.has(node.path)) continue
    const read = node.readKey ?? key
    readNodes.set(read, hashes.get(read) ?? null)
  }
  return {
    excerpts,
    readNodes: [...readNodes].map(([codeKey, contentHash]) => ({ codeKey, contentHash })),
  }
}

/** Adds `usage` to the session's spending, under a lock on its row. */
async function addSpend(
  reviewId: number,
  usage: CodingTrialUsage,
  trx: TransactionClientContract,
): Promise<RequirementReview> {
  const review = await RequirementReview.query({ client: trx })
    .where('id', reviewId)
    .forUpdate()
    .firstOrFail()
  review.merge({
    inputTokens: review.inputTokens + usage.input,
    cachedInputTokens: review.cachedInputTokens + usage.cachedInput,
    cacheWriteTokens: review.cacheWriteTokens + usage.cacheWrite,
    outputTokens: review.outputTokens + usage.output,
    spentUsd: review.spentUsd + usageCost(review, usage),
    calls: review.calls + 1,
  })
  await review.save()
  return review
}

/** Counts a call that failed: what it may have used still counts against the cap. */
export async function recordFailedCall(
  review: RequirementReview,
  usage: CodingTrialUsage,
): Promise<RequirementReview> {
  return db.transaction((trx) => addSpend(review.id, usage, trx))
}

/**
 * Counts the call and stores the requirement's verdict in one transaction, replacing the one
 * before (same row, resolution open again). Stored already stale when the session's map is no
 * longer the project's newest ready map (`current` false).
 */
export async function storeVerdict(
  review: RequirementReview,
  requirement: { id: number; projectId: number; userId: number },
  result: RequirementVerdictResult,
  readNodes: readonly ReadNode[],
  current: boolean,
): Promise<{ review: RequirementReview; verdict: RequirementVerdict }> {
  return db.transaction(async (trx) => {
    const spent = await addSpend(review.id, result.usage, trx)
    const fields = {
      projectId: requirement.projectId,
      userId: requirement.userId,
      requirementId: requirement.id,
      reviewId: review.id,
      codeMapId: review.codeMapId,
      repositoryUrl: review.repositoryUrl,
      commit: review.commit,
      verdict: result.verdict,
      comment: result.comment,
      missing: result.missing,
      evidence: result.evidence,
      readNodes: [...readNodes],
      providerKind: review.providerKind,
      providerModel: review.providerModel,
      resolution: RequirementVerdictResolution.Open,
      staleAt: current ? null : DateTime.now(),
    }
    const existing = await RequirementVerdict.query({ client: trx })
      .where('requirementId', requirement.id)
      .forUpdate()
      .first()
    if (existing) {
      existing.useTransaction(trx).merge(fields)
      await existing.save()
      return { review: spent, verdict: existing }
    }
    const verdict = await RequirementVerdict.create(fields, { client: trx })
    return { review: spent, verdict }
  })
}

/** A line range of a file at a commit on GitHub; null for a repository that is not github.com. */
export function evidenceUrl(
  repositoryUrl: string,
  commit: string,
  evidence: { path: string; fromLine: number; toLine: number },
): string | null {
  const repository = parseGithubRepository(repositoryUrl)
  if (!repository) return null
  const path = evidence.path.split('/').map(encodeURIComponent).join('/')
  const lines =
    evidence.fromLine === evidence.toLine
      ? `L${String(evidence.fromLine)}`
      : `L${String(evidence.fromLine)}-L${String(evidence.toLine)}`
  return `${repository.url}/blob/${commit}/${path}#${lines}`
}

/** The one way a verdict leaves the API: evidence as pointers, with their GitHub links. */
export function serializeVerdict(verdict: RequirementVerdict): RequirementVerdictOutput {
  return {
    id: verdict.id,
    requirementId: verdict.requirementId,
    reviewId: verdict.reviewId,
    codeMapId: verdict.codeMapId,
    commit: verdict.commit,
    verdict: verdict.verdict,
    comment: verdict.comment,
    missing: verdict.missing,
    evidence: verdict.evidence.map((item) => ({
      path: item.path,
      fromLine: item.fromLine,
      toLine: item.toLine,
      url: evidenceUrl(verdict.repositoryUrl, verdict.commit, item),
    })),
    provider: { kind: verdict.providerKind, model: verdict.providerModel },
    resolution: verdict.resolution,
    stale: verdict.staleAt !== null,
    createdAt: verdict.createdAt.toISO() ?? '',
    updatedAt: verdict.updatedAt.toISO() ?? '',
  }
}

/** The verdict with this id if `user` owns its project, else null: callers answer 404. */
export async function findOwnedVerdict(id: number, user: User): Promise<RequirementVerdict | null> {
  const verdict = await RequirementVerdict.find(id)
  if (!verdict) return null
  return (await findOwnedProject(verdict.projectId, user)) ? verdict : null
}

/**
 * Whether the code a verdict read may have changed in `map` (its content hashes keyed per
 * project, as stored): a node it read is not in the map, has another hash, or has none on either
 * side (a map without hashes cannot tell it unchanged). Pure.
 */
export function readCodeChanged(
  readNodes: readonly ReadNode[],
  hashes: ReadonlyMap<string, string | null>,
): boolean {
  return readNodes.some(({ codeKey, contentHash }) => {
    const now = hashes.get(codeKey)
    return contentHash === null || now === undefined || now === null || now !== contentHash
  })
}

/**
 * After a new ready map of the project (its hashes keyed as stored): every verdict still current
 * whose read code may have changed (`readCodeChanged`) becomes stale. Answers how many did.
 */
export async function markStaleVerdicts(projectId: number, map: CodeMapValue): Promise<number> {
  const verdicts = await RequirementVerdict.query()
    .where('projectId', projectId)
    .whereNull('staleAt')
    .select('id', 'readNodes')
  if (verdicts.length === 0) return 0
  const hashes = new Map(map.nodes.map((node) => [node.key, node.contentHash ?? null]))
  const stale = verdicts.filter((verdict) => readCodeChanged(verdict.readNodes, hashes))
  if (stale.length) {
    await RequirementVerdict.query()
      .whereIn(
        'id',
        stale.map((verdict) => verdict.id),
      )
      .whereNull('staleAt')
      .update({ staleAt: new Date(), updatedAt: new Date() })
  }
  return stale.length
}
