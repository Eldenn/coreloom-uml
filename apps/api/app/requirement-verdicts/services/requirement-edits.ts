import db from '@adonisjs/lucid/services/db'
import {
  lockProjectVerdicts,
  markVerdictStale,
} from '#app/requirement-verdicts/services/requirement-verdicts'
import type Requirement from '#app/requirements/models/requirement'
import {
  type RequirementFields,
  updateRequirement,
} from '#app/requirements/services/requirement-writes'

/**
 * Changes an owned requirement and, when what a verdict judges of it changed, makes its verdict
 * stale, in one transaction: `requirements` knows nothing of verdicts, so the edit starts here.
 * `gone` when it was deleted meanwhile.
 */
export async function editRequirement(
  requirement: Requirement,
  fields: Partial<RequirementFields>,
): Promise<Requirement | 'gone'> {
  return db.transaction(async (trx) => {
    await lockProjectVerdicts(requirement.projectId, trx)
    const updated = await updateRequirement(requirement.id, fields, trx)
    if (updated === 'gone') return 'gone'
    if (updated.restated) await markVerdictStale(requirement.id, trx)
    return updated.requirement
  })
}
