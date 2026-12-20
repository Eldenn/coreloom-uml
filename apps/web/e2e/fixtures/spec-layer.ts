// The specification layer of the Code tab (behind `requirement-verdicts` and `code-graph`): the
// project's requirements, their code links and verdicts, as the API answers them, placed on the
// code graph of `code-graph.ts`.
import type { RequirementCodeLink, RequirementVerdict } from '../../src/lib/requirement-verdicts'
import { COMMIT, PROJECTS_MODULE, STORE_ROUTE } from './code-graph'
import { link, requirements, verdict } from './requirement-verdicts'

export const PROJECT_TABLE = 'table:apps/api projects'
export const CODE_MAPS_MODULE = 'domain:apps/api/app/code-maps'
export const AUTH_MODULE = 'domain:apps/api/app/auth'
/** A commit older than the map's: evidence read there opens on GitHub only. */
export const OLD_COMMIT = '0a1b2c3d4e5f60718293a4b5c6d7e8f901234567'

export const [OWNER_ONLY, IMPORT_TIMEOUT, WEBHOOK_SECRET] = requirements

/** A confirmed link to a node of the newest map, with the file the node is in. */
function confirmed(
  id: number,
  requirementId: number,
  codeKey: string,
  kind: string,
  path: string,
): RequirementCodeLink {
  return {
    ...link(id, requirementId, codeKey, 'confirmed'),
    node: { kind, name: codeKey, path, line: 12 },
  }
}

/**
 * "Only the owner…" lives in two nodes of the projects module (a process and an entity, drawn
 * once the module's level is read) and is not met; "An import gives up…" lives in the code-maps
 * module and in the projects module, and is met; "A webhook secret…" has a proposed link only,
 * so it is not covered.
 */
export function specLinks(): RequirementCodeLink[] {
  return [
    confirmed(
      501,
      OWNER_ONLY.id,
      STORE_ROUTE,
      'process',
      'apps/api/app/projects/controllers/projects-controller.ts',
    ),
    confirmed(
      502,
      OWNER_ONLY.id,
      PROJECT_TABLE,
      'entity',
      'apps/api/app/projects/models/project.ts',
    ),
    confirmed(503, IMPORT_TIMEOUT.id, CODE_MAPS_MODULE, 'domain', 'apps/api/app/code-maps/'),
    confirmed(504, IMPORT_TIMEOUT.id, PROJECTS_MODULE, 'domain', 'apps/api/app/projects/'),
    link(
      505,
      WEBHOOK_SECRET.id,
      'apps/api/app/webhooks/services/webhook-secrets.ts#openSecret',
      'proposed',
    ),
  ]
}

export const EVIDENCE_PATH = 'apps/api/app/shared/authorization/assert-owner.ts'

export function specVerdicts(): RequirementVerdict[] {
  return [
    verdict(601, OWNER_ONLY.id, 'not_met', {
      comment: 'The update route skips the ownership check.',
      missing: ['A check before the update'],
    }),
    verdict(602, IMPORT_TIMEOUT.id, 'met', {
      commit: OLD_COMMIT,
      evidence: [
        {
          path: 'apps/api/app/jobs/import-github-code-map_job.ts',
          fromLine: 30,
          toLine: 42,
          url: `https://github.com/acme/coreloom/blob/${OLD_COMMIT}/apps/api/app/jobs/import-github-code-map_job.ts#L30-L42`,
        },
      ],
    }),
  ]
}

/** The map's commit, which the evidence of "Only the owner…" was read at. */
export const MAP_COMMIT = COMMIT
