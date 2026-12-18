import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { codeMapsEnabled } from '#app/code-maps/services/code-maps-flag'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import type User from '#app/users/models/user'

/** The code graph is computed and answered only while this holds for the map's owner. */
export function codeGraphEnabled(user: User): Promise<boolean> {
  return isFeatureEnabled(FeatureFlagKey.CodeGraph, user)
}

/** The graph routes answer 404 unless both `code-maps` and `code-graph` are on. */
export async function codeGraphRoutesEnabled(user: User): Promise<boolean> {
  return (await codeMapsEnabled(user)) && (await codeGraphEnabled(user))
}
