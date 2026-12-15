import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import type User from '#app/users/models/user'

export const MODEL_NOT_FOUND = { error: { message: 'Not found' } } as const

/** Every route of the architecture model answers 404 while this is false for the user. */
export function modelEnabled(user: User): Promise<boolean> {
  return isFeatureEnabled(FeatureFlagKey.ArchitectureModel, user)
}
