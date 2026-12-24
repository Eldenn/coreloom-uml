// The query keys of the requirements' links to the code, verdicts and estimates, apart from their
// hooks (`lib/requirement-verdicts.ts`) so that the hooks of the requirements, which those import,
// can refresh them without a cycle.
import type { StoredProvider } from '@/lib/llm-provider'

export const requirementReviewKeys = {
  /** Every project's links, verdicts and estimates. */
  root: ['requirement-verdicts'] as const,
  /** All that a write to a project's requirements, or to their links, changes. */
  all: (projectId: number) => ['requirement-verdicts', projectId] as const,
  links: (projectId: number) => [...requirementReviewKeys.all(projectId), 'links'] as const,
  verdicts: (projectId: number) => [...requirementReviewKeys.all(projectId), 'verdicts'] as const,
  estimate: (projectId: number, provider: StoredProvider | null) =>
    [
      ...requirementReviewKeys.all(projectId),
      'estimate',
      provider?.kind ?? null,
      provider?.model ?? null,
    ] as const,
}
