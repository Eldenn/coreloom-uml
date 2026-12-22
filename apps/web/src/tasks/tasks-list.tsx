// The table of the Tasks page: the API searches, filters and paginates (`GET /admin/tasks`). A row
// opens the task's sheet; the ticked ones are deleted together, after a confirmation that says what
// is lost. A running task is stopped, never deleted.
import type { ColumnDef } from '@tanstack/react-table'
import { Trash2Icon } from 'lucide-react'
import * as React from 'react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DataTable } from '@/components/ui/data-table'
import { RelativeTime } from '@/components/ui/relative-time'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import { useT } from '@/lib/locale'
import { type Task, useRemoveTasks, useTasks } from '@/lib/tasks'
import { TaskSheet, TaskStatusBadge } from '@/tasks/task-sheet'
import {
  TASK_QUEUES,
  TASK_STATUSES,
  TASKS_PAGE_SIZES,
  tasksQuery,
  type TasksSearch,
} from '@/tasks/tasks-query'

function Filter<Value extends string>({
  label,
  all,
  value,
  options,
  onChange,
}: {
  label: string
  all: string
  value: Value | undefined
  options: readonly { value: Value; label: string }[]
  onChange: (value: Value | undefined) => void
}) {
  return (
    <Select
      value={value ?? 'all'}
      onValueChange={(next) => {
        onChange(options.find((option) => option.value === next)?.value)
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className="w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{all}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** The date that says the most about a task: its end, its start, its next run, else its launch. */
const dateOf = (task: Task) => task.finishedAt ?? task.runsAt ?? task.startedAt ?? task.queuedAt

function useColumns(onOpen: (id: string) => void): ColumnDef<Task>[] {
  const t = useT()
  const nameOf = (task: Task) => t.jobs.names[task.name] ?? task.name
  return [
    {
      id: 'select',
      header: ({ table }) => {
        const rows = table.getRowModel().rows.filter((row) => row.original.removable)
        const ticked = rows.filter((row) => row.getIsSelected()).length
        return (
          <Checkbox
            aria-label={t.tasks.selectAll}
            disabled={rows.length === 0}
            checked={ticked > 0 && (ticked === rows.length || 'indeterminate')}
            onCheckedChange={(checked) => {
              for (const row of rows) row.toggleSelected(checked === true)
            }}
          />
        )
      },
      cell: ({ row }) =>
        row.original.removable && (
          <Checkbox
            aria-label={t.tasks.select(nameOf(row.original))}
            checked={row.getIsSelected()}
            onCheckedChange={(checked) => {
              row.toggleSelected(checked === true)
            }}
          />
        ),
    },
    {
      id: 'name',
      header: t.tasks.name,
      cell: ({ row: { original: task } }) => (
        <button
          type="button"
          className="cursor-pointer rounded-sm text-left font-medium text-foreground outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring"
          onClick={() => {
            onOpen(task.id)
          }}
        >
          {nameOf(task)}
        </button>
      ),
    },
    {
      id: 'status',
      header: t.tasks.status,
      cell: ({ row }) => <TaskStatusBadge task={row.original} />,
    },
    {
      id: 'queue',
      header: t.tasks.queue,
      cell: ({ row }) => <span className="font-mono text-[12px]">{row.original.queue}</span>,
    },
    {
      id: 'attempts',
      header: t.tasks.attempts,
      cell: ({ row }) => `${row.original.attempts} / ${row.original.maxAttempts}`,
    },
    {
      id: 'date',
      header: t.tasks.date,
      cell: ({ row }) => <RelativeTime date={dateOf(row.original)} />,
    },
  ]
}

export function TasksList({
  search,
  openId,
  onSearchChange,
  onOpen,
}: {
  search: TasksSearch
  openId: string | undefined
  onSearchChange: (search: TasksSearch) => void
  onOpen: (id: string | undefined) => void
}) {
  const t = useT()
  const query = tasksQuery(search, t.jobs.names)
  const tasks = useTasks(query)
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(() => new Set())
  const [removing, setRemoving] = React.useState<Task[]>([])
  const section = React.useRef<HTMLElement>(null)
  const columns = useColumns(onOpen)

  if (tasks.isError && !tasks.data)
    return (
      <Alert variant="destructive">
        <AlertDescription>{t.tasks.loadFailed}</AlertDescription>
      </Alert>
    )
  if (!tasks.data) return <Skeleton className="h-80" />

  const rows = tasks.data.data
  // A ticked task may have started, or left the page, since.
  const ticked = rows.filter((task) => selected.has(task.id) && task.removable)
  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label={t.tasks.title}
      className="flex flex-col gap-3 outline-none"
    >
      {tasks.data.truncated && (
        <p className="m-0 text-[13px] text-muted-foreground">{t.tasks.truncated}</p>
      )}
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(task) => task.id}
        filterPlaceholder={t.tasks.search}
        emptyText={t.tasks.empty}
        pageSizeOptions={TASKS_PAGE_SIZES}
        onRowSelectionChange={(chosen) => {
          setSelected(new Set(chosen.map((task) => task.id)))
        }}
        server={{
          searchable: true,
          rowCount: tasks.data.meta.total,
          loading: tasks.isPlaceholderData,
          // The page answered: a page emptied by a deletion shows the one before it.
          query: {
            page: tasks.isPlaceholderData ? query.page : tasks.data.meta.page,
            pageSize: query.perPage,
            search: search.q ?? '',
          },
          onQueryChange: (next) => {
            onSearchChange({
              ...search,
              q: next.search || undefined,
              page: next.page > 1 ? String(next.page) : undefined,
              size: next.pageSize === TASKS_PAGE_SIZES[0] ? undefined : String(next.pageSize),
            })
          },
        }}
        toolbar={() => (
          <div className="flex flex-wrap items-center gap-2">
            {ticked.length > 0 && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  setRemoving(ticked)
                }}
              >
                <Trash2Icon /> {t.tasks.removeSelected(ticked.length)}
              </Button>
            )}
            <Filter
              label={t.tasks.statusFilter}
              all={t.tasks.allStatuses}
              value={query.status}
              options={TASK_STATUSES.map((value) => ({ value, label: t.tasks.statuses[value] }))}
              onChange={(status) => {
                onSearchChange({ ...search, status, page: undefined })
              }}
            />
            <Filter
              label={t.tasks.queueFilter}
              all={t.tasks.allQueues}
              value={query.queue}
              options={TASK_QUEUES.map((value) => ({ value, label: value }))}
              onChange={(queue) => {
                onSearchChange({ ...search, queue, page: undefined })
              }}
            />
          </div>
        )}
      />
      <TaskSheet
        task={rows.find((task) => task.id === openId)}
        onClose={() => {
          onOpen(undefined)
        }}
        onRemove={(task) => {
          onOpen(undefined)
          setRemoving([task])
        }}
      />
      <RemoveDialog
        tasks={removing}
        onClose={() => {
          setRemoving([])
        }}
        // The button that opened it may be gone with the tasks.
        returnFocus={() => section.current?.focus()}
      />
    </section>
  )
}

function RemoveDialog({
  tasks,
  onClose,
  returnFocus,
}: {
  tasks: Task[]
  onClose: () => void
  returnFocus: () => void
}) {
  const t = useT().tasks
  const remove = useRemoveTasks()
  const waiting = tasks.filter((task) => task.status === 'queued').length
  return (
    <AlertDialog
      open={tasks.length > 0}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          returnFocus()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t.removeTitle(tasks.length)}</AlertDialogTitle>
          <AlertDialogDescription>
            {waiting > 0 ? t.removeWaiting(waiting) : t.removeEnded}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              remove.mutate(tasks, {
                onSuccess: ({ removed, refused }) => {
                  if (removed > 0) toast.success(t.removed(removed))
                  if (refused.length > 0) toast.error(t.removeRefused(refused.length))
                },
                onError: () => toast.error(t.removeFailed),
              })
            }}
          >
            {t.remove}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
