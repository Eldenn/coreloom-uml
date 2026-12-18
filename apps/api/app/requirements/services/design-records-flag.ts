import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import type User from '#app/users/models/user'

export const DESIGN_RECORDS_NOT_FOUND = { error: { message: 'Not found' } } as const

/** Every requirement and decision route answers 404 while this is false for the user. */
export function designRecordsEnabled(user: User): Promise<boolean> {
  return isFeatureEnabled(FeatureFlagKey.DesignRecords, user)
}

/**
 * Requirements proposed from a document: `requirement-extraction` on top of `design-records`, the
 * route answering 404 while either is off.
 */
export async function requirementExtractionEnabled(user: User): Promise<boolean> {
  return (
    (await designRecordsEnabled(user)) &&
    (await isFeatureEnabled(FeatureFlagKey.RequirementExtraction, user))
  )
}
