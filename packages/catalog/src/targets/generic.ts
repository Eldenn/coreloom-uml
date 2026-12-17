import { renderRoleBody } from '../render/role.ts'
import { teamLines } from '../render/team.ts'
import { deniedRights } from '../roles/matrix.ts'
import { deniedTools } from '../roles/tools.ts'
import { Target } from '../targets.ts'
import type { TargetTemplate } from './types.ts'

/** Any tool that follows the AGENTS.md convention: AGENTS.md alone. */
export const generic: TargetTemplate = {
  target: Target.Generic,
  name: 'AGENTS.md',
  verifiedOn: '2026-11-08',
  sources: ['https://agents.md'],
  readsAgentsMd: true,
  recommendations: () => [],
  // The convention has no role file and no way to start a tool as one: nothing is enforced.
  role: (role, context) => ({
    files: [
      {
        path: `.agents/roles/${role.slug}.md`,
        content: renderRoleBody(role, {
          checks: context.checks,
          instructionRights: deniedRights(role),
          instructionTools: deniedTools(role, context.tools),
          team: teamLines(role, context.place),
        }),
      },
    ],
    launch: null,
    enforced: [],
    enforcedTools: [],
  }),
}
