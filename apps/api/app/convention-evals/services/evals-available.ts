import app from '@adonisjs/core/services/app'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import EvalSandboxes from '#app/convention-evals/services/eval-sandbox'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import type User from '#app/users/models/user'

/** Behind the `convention-evals` flag and E2B: the routes and the assistant's actions alike. */
export async function conventionEvalsAvailable(user: User): Promise<boolean> {
  if (!(await app.container.make(EvalSandboxes)).configured()) return false
  return isFeatureEnabled(FeatureFlagKey.ConventionEvals, user)
}
