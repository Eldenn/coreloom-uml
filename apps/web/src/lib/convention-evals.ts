// Convention tests of an agent configuration (behind `convention-evals`), planned and started
// through the assistant: one run asked again while it goes (`GET …/evals/:runId`), the
// configuration's past runs (`GET …/evals`), asked again while one of them goes, the trend of the
// owner's verdicts, the kept tasks, and the owner's verdict on a trial. The API runs the trials in
// its worker; these routes call no model.
import { skipToken, useMutation, useQuery } from '@tanstack/react-query'

import { client } from '@/lib/client'
import { isRunActive } from '@/lib/convention-eval-results'
import { queryClient } from '@/lib/query'

/** How often the screen asks how a running test stands. */
const RUN_POLL_INTERVAL_MS = 3000
/** Past runs per page. */
export const EVAL_RUNS_PER_PAGE = 10
/**
 * Kept tasks asked in one page: `GENERATED_TASK_LIMITS.perConfig` (30) active ones, plus room for
 * the retired ones, which come last.
 */
const KEPT_TASKS_MAX = 100

export const conventionEvalKeys = {
  all: (configId: number) => ['agent-configs', 'detail', configId, 'evals'] as const,
  runs: (configId: number) => ['agent-configs', 'detail', configId, 'evals', 'runs'] as const,
  runsPage: (configId: number, page: number) =>
    ['agent-configs', 'detail', configId, 'evals', 'runs', page] as const,
  run: (configId: number, runId: number) =>
    ['agent-configs', 'detail', configId, 'evals', 'run', runId] as const,
  trend: (configId: number) => ['agent-configs', 'detail', configId, 'evals', 'trend'] as const,
  tasks: (configId: number) => ['agent-configs', 'detail', configId, 'evals', 'tasks'] as const,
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

/** The owner's verdict on a trial: both answers, `unusable`, or null to remove it. */
export type TrialVerdict = Parameters<
  typeof client.api.agentConfigs.evals.trials.judge
>[0]['body']['verdict']

/**
 * Sets or removes the owner's verdict on one trial of an ended run, then reads the run, the list
 * and the trend again (all under the configuration's evals key): each counts the verdicts.
 */
export function useSetTrialVerdict(configId: number, runId: number) {
  return useMutation({
    mutationFn: ({ trialId, verdict }: { trialId: number; verdict: TrialVerdict }) =>
      client.api.agentConfigs.evals.trials.judge({
        params: { id: configId, runId, trialId },
        body: { verdict },
      }),
    // Read again whether it saved or not: of two overlapping saves, the screen shows the server's.
    onSettled: () => queryClient.invalidateQueries({ queryKey: conventionEvalKeys.all(configId) }),
  })
}

/** The owner's verdicts of the newest ended runs, oldest first: the chart's points. */
export function useEvalTrend(configId: number) {
  return useQuery({
    queryKey: conventionEvalKeys.trend(configId),
    queryFn: () => client.api.agentConfigs.evals.trend({ params: { id: configId } }),
    retry: false,
  })
}

/** The configuration's kept tasks with their state: at most `KEPT_TASKS_MAX`, one page. */
export function useKeptTasks(configId: number) {
  return useQuery({
    queryKey: conventionEvalKeys.tasks(configId),
    queryFn: () =>
      client.api.agentConfigs.evals.tasks({
        params: { id: configId },
        query: { perPage: KEPT_TASKS_MAX },
      }),
    retry: false,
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
