import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { codeMapsEnabled } from '#app/code-maps/services/code-maps-flag'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import { designRecordsEnabled } from '#app/requirements/services/design-records-flag'
import type User from '#app/users/models/user'

export const REQUIREMENT_VERDICTS_NOT_FOUND = { error: { message: 'Not found' } } as const

/**
 * Requirement links and verdicts: `requirement-verdicts` on top of `design-records` and
 * `code-maps`. Every route of `app/requirement-verdicts/` answers 404 while this is false for the
 * caller, and the design review leaves out `unlinked_requirement` while it is false for the
 * project's owner.
 */
export async function requirementVerdictsEnabled(user: User): Promise<boolean> {
  return (
    (await isFeatureEnabled(FeatureFlagKey.RequirementVerdicts, user)) &&
    (await designRecordsEnabled(user)) &&
    (await codeMapsEnabled(user))
  )
}
