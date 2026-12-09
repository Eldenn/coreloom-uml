// Convention tests of an agent configuration (behind `convention-evals`), planned and started
// through the assistant: one run asked again while it goes (`GET …/evals/:runId`) and the
// configuration's past runs (`GET …/evals`), asked again while one of them goes. The API runs the
// trials in its worker; these routes call no model.
import { skipToken, useMutation, useQuery } from '@tanstack/react-query'

import { client } from '@/lib/client'
import { isRunActive } from '@/lib/convention-eval-results'
import { queryClient } from '@/lib/query'

/** How often the screen asks how a running test stands. */
const RUN_POLL_INTERVAL_MS = 3000
/** Past runs per page. */
export const EVAL_RUNS_PER_PAGE = 10

export const conventionEvalKeys = {
  all: (configId: number) => ['agent-configs', 'detail', configId, 'evals'] as const,
  runs: (configId: number) => ['agent-configs', 'detail', configId, 'evals', 'runs'] as const,
  runsPage: (configId: number, page: number) =>
    ['agent-configs', 'detail', configId, 'evals', 'runs', page] as const,
  run: (configId: number, runId: number) =>
    ['agent-configs', 'detail', configId, 'evals', 'run', runId] as const,
}

/**
 * The configuration's runs, newest first, asked again while one of the page is queued or running,
 * so a run left or reloaded meanwhile still ends in the list. A 404 means the feature cannot run
 * on this server.
 */
export function useEvalRuns(configId: number, page: number) {
  return useQuery({
    queryKey: conventionEvalKeys.runsPage(configId, page),
    queryFn: () =>
      client.api.agentConfigs.evals.index({
        params: { id: configId },
        query: { page, perPage: EVAL_RUNS_PER_PAGE },
      }),
    retry: false,
    placeholderData: (previous) => previous,
    refetchInterval: (query) =>
      query.state.data?.data.some((run) => isRunActive(run.status)) ? RUN_POLL_INTERVAL_MS : false,
  })
}

/** One run and its trials, asked again while it is queued or running, then left alone. */
export function useEvalRun(configId: number, runId: number | null) {
  return useQuery({
    queryKey: conventionEvalKeys.run(configId, runId ?? 0),
    queryFn:
      runId === null
        ? skipToken
        : () => client.api.agentConfigs.evals.show({ params: { id: configId, runId } }),
    refetchInterval: (query) => {
      const status = query.state.data?.run.status
      if (query.state.status === 'error') return false
      return status === undefined || isRunActive(status) ? RUN_POLL_INTERVAL_MS : false
    },
  })
}

export const evalSettingsKey = ['admin', 'convention-evals'] as const

/** The instance's cap of a test and its bounds, for the admin's settings. */
export function useEvalSettings() {
  return useQuery({
    queryKey: evalSettingsKey,
    queryFn: () => client.api.admin.conventionEvals.show({}),
  })
}

/** Saves the instance's cap. */
export function useSaveEvalSettings() {
  return useMutation({
    mutationFn: (capUsd: number) => client.api.admin.conventionEvals.update({ body: { capUsd } }),
    onSuccess: (settings) => {
      queryClient.setQueryData(evalSettingsKey, settings)
      return queryClient.invalidateQueries({ queryKey: ['agent-configs', 'detail'] })
    },
  })
}
