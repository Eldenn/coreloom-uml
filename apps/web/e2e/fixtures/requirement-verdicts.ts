// The Design tab's requirement links and verdicts (behind `requirement-verdicts`): their fixtures,
// as the API answers them (`apps/api/app/requirement-verdicts/validators/*-output.ts`).
import type {
  RequirementCodeLink,
  RequirementReview,
  RequirementVerdict,
  ReviewEstimate,
} from '../../src/lib/requirement-verdicts'
import { COMMIT, MAP_ID, PROJECT_ID } from './code-graph'

const AT = '2026-12-15T09:00:00.000Z'

export const PROVIDER = { kind: 'anthropic', model: 'claude-sonnet-4-5' } as const

export const requirements = [
  {
    id: 11,
    projectId: PROJECT_ID,
    category: 'functional' as const,
    priority: 'must' as const,
    statement: 'Only the owner of a project can change it.',
    measure: null,
    createdAt: AT,
    updatedAt: AT,
  },
  {
    id: 12,
    projectId: PROJECT_ID,
    category: 'functional' as const,
    priority: 'must' as const,
    statement: 'A code map import gives up after ten minutes.',
    measure: null,
    createdAt: AT,
    updatedAt: AT,
  },
  {
    id: 13,
    projectId: PROJECT_ID,
    category: 'security' as const,
    priority: 'must' as const,
    statement: 'A webhook secret is never answered twice.',
    measure: null,
    createdAt: AT,
    updatedAt: AT,
  },
]

export function link(
  id: number,
  requirementId: number,
  codeKey: string,
  state: RequirementCodeLink['state'],
  options: { orphaned?: boolean; origin?: RequirementCodeLink['origin'] } = {},
): RequirementCodeLink {
  const hash = codeKey.indexOf('#')
  const path = hash === -1 ? codeKey : codeKey.slice(0, hash)
  const name = hash === -1 ? codeKey : codeKey.slice(hash + 1)
  return {
    id,
    requirementId,
    codeKey,
    state,
    orphaned: options.orphaned ?? false,
    origin: options.origin ?? 'model',
    proposedCommit: COMMIT,
    provider: options.origin === 'owner' ? null : PROVIDER,
    node: options.orphaned ? null : { kind: 'function', name, path, line: 12 },
    createdAt: AT,
    updatedAt: AT,
  }
}

export const ownerCheck = 'apps/api/app/shared/authorization/assert-owner.ts#assertOwner'
export const importTimeout = 'apps/api/app/jobs/import-github-code-map_job.ts#process'
export const webhookSecret = 'apps/api/app/webhooks/services/webhook-secrets.ts#openSecret'

export function verdict(
  id: number,
  requirementId: number,
  value: RequirementVerdict['verdict'],
  options: Partial<RequirementVerdict> = {},
): RequirementVerdict {
  return {
    id,
    requirementId,
    reviewId: 77,
    codeMapId: MAP_ID,
    commit: COMMIT,
    verdict: value,
    comment: 'The check runs before every write.',
    missing: [],
    evidence: [
      {
        path: 'apps/api/app/shared/authorization/assert-owner.ts',
        fromLine: 4,
        toLine: 18,
        url: `https://github.com/acme/coreloom/blob/${COMMIT}/apps/api/app/shared/authorization/assert-owner.ts#L4-L18`,
      },
    ],
    provider: PROVIDER,
    resolution: 'open',
    stale: false,
    createdAt: AT,
    updatedAt: AT,
    ...options,
  }
}

export const estimate: ReviewEstimate = {
  codeMapId: MAP_ID,
  requirementIds: [11, 12, 13],
  unreadableRequirementIds: [],
  priced: true,
  perCall: { inputTokens: 40_000, outputTokens: 2_000, usd: 0.15 },
  totalTokens: 126_000,
  totalUsd: 0.45,
  capUsd: 5,
  requirementsAllowed: 33,
  defaultCapUsd: 5,
  capTokens: null,
  minCapUsd: 0.5,
  maxCapUsd: 50,
  pricesCheckedOn: '2026-11-30',
}

export function review(calls: number, spentUsd: number, id = 77): RequirementReview {
  return {
    id,
    projectId: PROJECT_ID,
    codeMapId: MAP_ID,
    commit: COMMIT,
    provider: PROVIDER,
    capUsd: 5,
    capTokens: null,
    spentUsd,
    tokens: { input: calls * 30_000, cachedInput: 0, cacheWrite: 0, output: calls * 800 },
    calls,
    sandboxHeld: true,
    ended: false,
    expired: false,
    createdAt: AT,
  }
}
