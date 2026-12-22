// The admin's Tasks page (`/admin/tasks`): every background job of every queue, a page at a time,
// and what the admin does with them. The header's panel (`queue-jobs.ts`) reads the same queues, so
// each write reloads both.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { client } from '@/lib/client'
import { queueJobsKey, refreshedBy } from '@/lib/queue-jobs'

export type TasksPage = Awaited<ReturnType<typeof client.api.admin.tasks.index>>
export type Task = TasksPage['data'][number]
export type TaskStatus = Task['status']
export type TasksQuery = NonNullable<Parameters<typeof client.api.admin.tasks.index>[0]['query']>

export const tasksKey = ['admin', 'tasks'] as const

const BUSY_POLL_MS = 3_000
const IDLE_POLL_MS = 15_000

export function useTasks(query: TasksQuery) {
  return useQuery({
    queryKey: [...tasksKey, query],
    queryFn: () => client.api.admin.tasks.index({ query }),
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) =>
      state.data?.data.some((task) => task.status === 'running' || task.status === 'queued')
        ? BUSY_POLL_MS
        : IDLE_POLL_MS,
  })
}

function useRefreshTasks() {
  const queryClient = useQueryClient()
  // Also after a refusal: the task is no longer what the screen says.
  return () =>
    Promise.all(
      [tasksKey, queueJobsKey].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    )
}

export function useStopTask() {
  const refresh = useRefreshTasks()
  return useMutation({
    mutationFn: (task: Task) => client.api.admin.tasks.stop({ body: { id: task.id } }),
    onSettled: refresh,
  })
}

export function useRetryTask() {
  const refresh = useRefreshTasks()
  return useMutation({
    mutationFn: (task: Task) => client.api.admin.tasks.retry({ body: { id: task.id } }),
    onSettled: refresh,
  })
}

export function useRemoveTasks() {
  const refresh = useRefreshTasks()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (tasks: Task[]) =>
      client.api.admin.tasks.remove({ body: { ids: tasks.map((task) => task.id) } }),
    onSettled: async (_result, _error, tasks) => {
      // A waiting job deleted ends what waited for it (a code map, a convention test).
      for (const queryKey of new Set(tasks.flatMap((task) => refreshedBy(task.name))))
        void queryClient.invalidateQueries({ queryKey })
      await refresh()
    },
  })
}
