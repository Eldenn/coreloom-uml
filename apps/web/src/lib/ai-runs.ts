// The runs of the owner's model as jobs (`ai_runs`): a run is started by its kind's own route,
// then only read here, so leaving or reloading the page changes nothing to it. While the newest
// run of a kind waits or runs, the list is read again every few seconds, and what the run stores
// (the proposed rules, the verdicts) is read again each time it moves and once it ends.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { client } from '@/lib/client'
import { designReviewKey } from '@/lib/design-records'
import { requirementReviewKeys } from '@/lib/requirement-verdict-keys'

export type AiRuns = Awaited<ReturnType<typeof client.api.projects.aiRuns.index>>
export type AiRun = AiRuns['data'][number]
export type AiRunKind = AiRun['kind']
export type AiRunOutcome = NonNullable<AiRun['outcome']>

export const aiRunKeys = {
  all: ['ai-runs'] as const,
  list: (projectId: number, kind: AiRunKind) => [...aiRunKeys.all, projectId, kind] as const,
}

export const codeRuleProposalKeys = {
  all: ['code-rule-proposals'] as const,
  list: (projectId: number) => [...codeRuleProposalKeys.all, projectId] as const,
}

/** What a run of each kind stores: read again as it moves. */
function resultKeys(projectId: number, kind: AiRunKind): readonly (readonly unknown[])[] {
  return kind === 'code_rules'
    ? [codeRuleProposalKeys.list(projectId)]
    : // The verdicts, the links, the estimate, and the design review that reads them.
      [requirementReviewKeys.all(projectId), designReviewKey(projectId)]
}

/** While the newest run waits or runs, its state is read again this often. */
const ACTIVE_POLL_MS = 3_000

/** Whether a run still waits or runs: at most one per project. */
export function isActiveRun(run: Pick<AiRun, 'status'> | undefined): boolean {
  return run?.status === 'queued' || run?.status === 'running'
}

/** What tells two reads of a run apart: its state and how far it got. */
function mark(run: AiRun | undefined): string {
  return run ? `${String(run.id)} ${run.status} ${String(run.progress.done)}` : ''
}

/** The project's latest runs of `kind`, newest first; polled while the newest waits or runs. */
export function useAiRuns(projectId: number, kind: AiRunKind, enabled = true) {
  const queryClient = useQueryClient()
  const queryKey = aiRunKeys.list(projectId, kind)
  return useQuery({
    queryKey,
    queryFn: async () => {
      const before = queryClient.getQueryData<AiRuns>(queryKey)?.data.at(0)
      const after = await client.api.projects.aiRuns.index({
        params: { id: projectId },
        query: { kind },
      })
      // The run moved or ended since the last read: what it stored is read again.
      if (before !== undefined && mark(before) !== mark(after.data.at(0)))
        for (const key of resultKeys(projectId, kind))
          void queryClient.invalidateQueries({ queryKey: key })
      return after
    },
    enabled,
    refetchInterval: (query) =>
      isActiveRun(query.state.data?.data.at(0)) ? ACTIVE_POLL_MS : false,
  })
}

/** Asks a run to stop: its job ends it after the call under way. */
export function useCancelRun() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (run: Pick<AiRun, 'id'>) => client.api.aiRuns.cancel({ params: { id: run.id } }),
    // 409: it ended meanwhile; either way the list is behind.
    onSettled: () => queryClient.invalidateQueries({ queryKey: aiRunKeys.all }),
  })
}
