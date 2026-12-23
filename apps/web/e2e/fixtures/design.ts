// The Design tab's records: as many requirements as a test wants, and decisions, as the API
// answers them (`apps/api/app/{requirements,decisions}/validators/*-output.ts`).
import type { Decision, DesignModelFinding, Requirement } from '../../src/lib/design-records'
import { REQUIREMENT_CATEGORIES } from '../../src/lib/design-views'
import { ARCHITECTURE_ID, PROJECT_ID } from './code-graph'

const AT = '2026-12-15T09:00:00.000Z'

const SUBJECTS = [
  'Only the owner of a project can change it.',
  'A code map import gives up after ten minutes and says why.',
  'A webhook secret is never answered twice.',
  'The editor opens a diagram of 200 elements in under a second on a mid-range laptop, whatever the browser, and keeps what was typed when the network drops in the middle of a save.',
  'The API stays available when the model provider is down.',
]

/** `count` requirements, "must" first as the API lists them; the statement ends with its rank. */
export function manyRequirements(count: number): Requirement[] {
  const must = Math.ceil(count / 3)
  return Array.from({ length: count }, (_, index) => ({
    id: 1001 + index,
    projectId: PROJECT_ID,
    category: REQUIREMENT_CATEGORIES[index % REQUIREMENT_CATEGORIES.length] ?? 'functional',
    priority: index < must ? ('must' as const) : ('should' as const),
    statement: `${SUBJECTS[index % SUBJECTS.length] ?? ''} (${String(index + 1)})`,
    measure: index % 4 === 3 ? 'p95 under 1 s' : null,
    createdAt: AT,
    updatedAt: AT,
  }))
}

export function decision(id: number, title: string, more: Partial<Decision> = {}): Decision {
  return {
    id,
    projectId: PROJECT_ID,
    title,
    context: 'The team is small and the load moderate.',
    options: [
      { name: 'One modular monolith', pros: 'One deployment.', cons: null },
      { name: 'Several services', pros: null, cons: 'A network between modules.' },
    ],
    chosen: 'One modular monolith',
    consequences: 'One database to operate.',
    status: 'accepted',
    supersededById: null,
    supersedesId: null,
    origin: 'owner',
    requirementIds: [],
    diagramIds: [],
    parts: [],
    elements: [],
    createdAt: AT,
    updatedAt: AT,
    ...more,
  }
}

/** What the owner's model found in a view. */
export function viewFinding(
  id: number,
  more: Partial<DesignModelFinding> = {},
): DesignModelFinding {
  return {
    id,
    architectureId: ARCHITECTURE_ID,
    diagramId: null,
    requirementId: null,
    decisionId: null,
    severity: 'medium',
    comment: 'No view shows where this lives.',
    resolution: 'open',
    createdAt: AT,
    ...more,
  }
}
