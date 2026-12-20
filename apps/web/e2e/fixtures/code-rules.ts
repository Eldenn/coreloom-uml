// The Design tab's rules found in the code (behind `requirement-verdicts` and `code-graph`): their
// fixtures, as the API answers them (`apps/api/app/requirement-verdicts/validators/*-output.ts`).
import type { RuleModules, RuleProposal, RuleProposals } from '../../src/lib/code-rule-passes'
import { COMMIT, MAP_ID } from './code-graph'
import { review } from './requirement-verdicts'

export const PROJECTS_MODULE = 'domain:apps/api/app/projects'
export const WEBHOOKS_MODULE = 'domain:apps/api/app/webhooks'
export const HEALTH_MODULE = 'domain:apps/api/app/health'

const MODULES: RuleModules['modules'] = [
  {
    key: PROJECTS_MODULE,
    kind: 'domain',
    name: 'Projects',
    path: 'apps/api/app/projects',
    nodes: { validators: 3, guards: 1, routes: 6, jobs: 0 },
    readable: true,
  },
  {
    key: WEBHOOKS_MODULE,
    kind: 'domain',
    name: 'Webhooks',
    path: 'apps/api/app/webhooks',
    nodes: { validators: 2, guards: 0, routes: 4, jobs: 1 },
    readable: true,
  },
  {
    key: HEALTH_MODULE,
    kind: 'domain',
    name: 'Health',
    path: 'apps/api/app/health',
    nodes: { validators: 0, guards: 0, routes: 0, jobs: 0 },
    readable: false,
  },
]

/**
 * The modules route's answer: with no open session (`null`), no module and no map; with the
 * open session 77, the modules of its map and the passes it made.
 */
export function ruleModules(session: { made: number } | null): RuleModules {
  return {
    review: session ? { id: 77, expired: false, passes: { made: session.made, max: 60 } } : null,
    codeMapId: session ? MAP_ID : null,
    modules: session ? MODULES : [],
    priced: true,
    perCall: { inputTokens: 80_000, outputTokens: 4_000, usd: 0.3 },
    totalTokens: session ? 168_000 : 0,
    totalUsd: session ? 0.6 : 0,
    capUsd: 5,
    passesAllowed: 16,
    passesPerReview: 60,
    pricesCheckedOn: '2026-11-30',
  }
}

export const nameRule: RuleProposal = {
  statement: 'A project name is at most 120 characters long.',
  category: 'functional',
  priority: 'must',
  evidence: [
    {
      path: 'apps/api/app/projects/validators/projects-input.ts',
      fromLine: 8,
      toLine: 12,
      url: `https://github.com/acme/coreloom/blob/${COMMIT}/apps/api/app/projects/validators/projects-input.ts#L8-L12`,
    },
  ],
  codeKeys: ['apps/api/app/projects/validators/projects-input.ts#createProjectInput'],
}

export const ownerRule: RuleProposal = {
  statement: 'Only the owner of a project can delete it.',
  category: 'security',
  priority: 'must',
  evidence: [
    {
      path: 'apps/api/app/projects/controllers/projects-controller.ts',
      fromLine: 40,
      toLine: 44,
      url: `https://github.com/acme/coreloom/blob/${COMMIT}/apps/api/app/projects/controllers/projects-controller.ts#L40-L44`,
    },
  ],
  codeKeys: [],
}

/** One pass's answer on `moduleKey`, after `passes` passes of the session spending `spentUsd`. */
export function passAnswer(
  moduleKey: string,
  proposals: RuleProposal[],
  passes: number,
  spentUsd: number,
): RuleProposals {
  return {
    moduleKey,
    commit: COMMIT,
    proposals,
    review: review(0, spentUsd),
    passes: { made: passes, max: 60 },
    dropped: { invalid: 0, filtered: 0, unanchored: 0, duplicate: 1, extra: 0, evidence: 0 },
    files: { read: 4, omitted: 0 },
  }
}
