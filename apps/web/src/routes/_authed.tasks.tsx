// The admin's Tasks page: every background job, searched, filtered and managed. Only the default
// account (`user.isAdmin`) gets here; the API refuses everyone else anyway. The search, the filters
// and the page are in the URL, and `?task=<queue>:<id>` opens a task's sheet.
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'

import { meQueryOptions } from '@/auth/auth-context'
import { PageHeader } from '@/components/app-shell'
import { useT } from '@/lib/locale'
import { TasksList } from '@/tasks/tasks-list'

/** A URL parameter: kept as text (the router reads `2` as a number), dropped when malformed. */
const param = z.union([z.string(), z.number()]).transform(String).optional().catch(undefined)

const searchSchema = z.object({
  q: param,
  status: param,
  queue: param,
  page: param,
  size: param,
  task: param,
})

export const Route = createFileRoute('/_authed/tasks')({
  validateSearch: searchSchema,
  beforeLoad: async ({ context }) => {
    const user = await context.queryClient.query({ ...meQueryOptions, staleTime: 'static' })
    if (!user?.isAdmin) throw redirect({ to: '/projects', replace: true })
  },
  staticData: { crumb: (t) => t.nav.tasks },
  component: TasksPage,
})

function TasksPage() {
  const t = useT().tasks
  const navigate = useNavigate({ from: Route.fullPath })
  const { task, ...search } = Route.useSearch()
  return (
    <>
      <PageHeader title={t.title} description={t.description} />
      <TasksList
        search={search}
        openId={task}
        onSearchChange={(next) => void navigate({ search: { ...next, task }, replace: true })}
        onOpen={(id) => void navigate({ search: { ...search, task: id }, replace: true })}
      />
    </>
  )
}
