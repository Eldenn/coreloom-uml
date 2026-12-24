// Starting the requirement review (kind `requirement_verdicts`): a run of the owner's model as a
// job. Its state is read with `useAiRuns` (`ai-runs.ts`), its verdicts with `useRequirementVerdicts`.
import { useMutation, useQueryClient } from '@tanstack/react-query'

import { aiRunKeys } from '@/lib/ai-runs'
import { client } from '@/lib/client'
import type { StoredProvider } from '@/lib/llm-provider'
import { callBody } from '@/lib/llm-provider-body'
import { jobLaunched } from '@/lib/queue-jobs'
import type { VerdictRunScope } from '@/lib/requirement-verdicts'

/**
 * Starts a review as a run: the API queues the job and answers the run. Without `requirementIds`
 * it judges every requirement the estimate counts for the same `scope` (`pending` by default). A refusal (a run already there, no map to
 * read, nothing to judge, a cap below one verdict, a provider that cannot be used) is the
 * mutation's error.
 */
export function useStartVerdictRun(projectId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (run: {
      requirementIds?: readonly number[]
      scope?: VerdictRunScope
      provider: StoredProvider
      capUsd: number | undefined
      locale: 'en' | 'fr'
    }) =>
      client.api.projects.verdictRuns.store({
        params: { id: projectId },
        body: {
          ...(run.requirementIds ? { requirementIds: [...run.requirementIds] } : {}),
          ...(run.scope ? { scope: run.scope } : {}),
          ...callBody(run.provider),
          ...(run.capUsd === undefined ? {} : { capUsd: run.capUsd }),
          locale: run.locale,
        },
      }),
    onSuccess: () => {
      jobLaunched()
    },
    // Refused or not, the runs are read again: 409 means one is there already.
    onSettled: () => queryClient.invalidateQueries({ queryKey: aiRunKeys.all }),
  })
}
