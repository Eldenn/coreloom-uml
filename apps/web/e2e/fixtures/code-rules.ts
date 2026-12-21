// The Design tab's rules found in the code (behind `requirement-verdicts` and `code-graph`): their
// fixtures, as the API answers them (`apps/api/app/requirement-verdicts/validators/*-output.ts`).
import type { AiRun } from '../../src/lib/ai-runs'
import type { RuleModules, RuleProposal } from '../../src/lib/code-rule-passes'
import { COMMIT, MAP_ID, PROJECT_ID } from './code-graph'
import { PROVIDER } from './requirement-verdicts'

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

/** The modules route's answer: the modules of the newest ready map and what a pass may cost. */
export const ruleModules: RuleModules = {
  codeMapId: MAP_ID,
  modules: MODULES,
  priced: true,
  perCall: { inputTokens: 80_000, outputTokens: 4_000, usd: 0.3 },
  totalTokens: 168_000,
  totalUsd: 0.6,
  capUsd: 5,
  passesAllowed: 16,
  passesPerRun: 60,
  defaultCapUsd: 5,
  capTokens: null,
  minCapUsd: 1,
  maxCapUsd: 50,
  pricesCheckedOn: '2026-11-30',
}

const AT = '2026-12-20T09:00:00.000Z'

/**
 * A run as `GET /projects/:id/ai-runs?kind=` lists it: of the rules search, unless `more` says
 * otherwise. Nothing is counted against its cap until `more` says what its job spent.
 */
export function run(
  status: AiRun['status'],
  done: number,
  total: number,
  outcome: AiRun['outcome'] = null,
  more: Partial<AiRun> = {},
): AiRun {
  const ended = status !== 'queued' && status !== 'running'
  return {
    id: 91,
    projectId: PROJECT_ID,
    kind: 'code_rules',
    status,
    provider: PROVIDER,
    capUsd: 5,
    capTokens: null,
    spentUsd: null,
    tokens: null,
    params: {},
    progress: { done, total },
    outcome,
    cancelRequested: false,
    createdAt: AT,
    startedAt: status === 'queued' ? null : AT,
    endedAt: ended ? AT : null,
    ...more,
  }
}

export const nameRule: RuleProposal = {
  id: 501,
  aiRunId: 91,
  moduleKey: PROJECTS_MODULE,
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
  commit: COMMIT,
  createdAt: AT,
}

export const ownerRule: RuleProposal = {
  id: 502,
  aiRunId: 91,
  moduleKey: PROJECTS_MODULE,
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
  commit: COMMIT,
  createdAt: AT,
}

/** A rule a run read at an older commit than the newest map's. */
export const olderRule: RuleProposal = {
  id: 503,
  aiRunId: null,
  moduleKey: WEBHOOKS_MODULE,
  statement: 'A webhook URL uses https.',
  category: 'security',
  priority: 'should',
  evidence: [],
  codeKeys: [],
  commit: '0123456789abcdef0123456789abcdef01234567',
  createdAt: AT,
}
