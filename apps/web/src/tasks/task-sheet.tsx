// One background task, for the admin: where it stands, when it ran, the kind of error it ended
// with, and what can be done with it. The API never answers a job's data nor its error's message.
import { RotateCcwIcon, SquareIcon, Trash2Icon } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DescriptionList } from '@/components/ui/description-list'
import { RelativeTime } from '@/components/ui/relative-time'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { toast } from '@/components/ui/sonner'
import { formatDuration } from '@/lib/ai'
import { useLocale, useT } from '@/lib/locale'
import { type Task, type TaskStatus, useRetryTask, useStopTask } from '@/lib/tasks'
import type { Messages } from '@/messages'
import { taskDuration } from '@/tasks/tasks-query'

const STATUS_BADGES: Record<
  TaskStatus,
  'warning' | 'success' | 'secondary' | 'destructive' | 'outline'
> = {
  running: 'warning',
  queued: 'secondary',
  scheduled: 'outline',
  done: 'success',
  failed: 'destructive',
  stopped: 'secondary',
}

export function TaskStatusBadge({ task }: { task: Task }) {
  const t = useT().tasks
  return (
    <Badge variant={STATUS_BADGES[task.status]}>
      {task.stopping ? t.stopping : t.statuses[task.status]}
    </Badge>
  )
}

export function TaskSheet({
  task,
  onClose,
  onRemove,
}: {
  task: Task | undefined
  onClose: () => void
  onRemove: (task: Task) => void
}) {
  return (
    <Sheet
      open={task !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg">
        {task && <TaskSheetBody task={task} onRemove={onRemove} />}
      </SheetContent>
    </Sheet>
  )
}

const when = (date: string | null) => date && <RelativeTime date={date} />

function TaskSheetBody({ task, onRemove }: { task: Task; onRemove: (task: Task) => void }) {
  const t = useT()
  const { locale } = useLocale()
  // eslint-disable-next-line react-hooks/purity -- the page is read again every few seconds while a task runs, which moves this on.
  const duration = taskDuration(task, Date.now())
  return (
    <>
      <SheetHeader className="border-b border-border">
        <SheetTitle className="flex flex-wrap items-center gap-2">
          {t.jobs.names[task.name] ?? task.name} <TaskStatusBadge task={task} />
        </SheetTitle>
        <SheetDescription className="font-mono text-[12px] break-all">{task.name}</SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-6 p-4">
        <DescriptionList
          layout="grid"
          columns={2}
          items={[
            {
              term: t.tasks.id,
              value: <code className="break-all">{task.id}</code>,
              copy: task.id,
              wide: true,
            },
            { term: t.tasks.queuedAt, value: when(task.queuedAt) },
            ...(task.runsAt ? [{ term: t.tasks.runsAt, value: when(task.runsAt) }] : []),
            { term: t.tasks.startedAt, value: when(task.startedAt) },
            { term: t.tasks.finishedAt, value: when(task.finishedAt) },
            {
              term: t.tasks.duration,
              value: duration === null ? null : formatDuration(duration, locale),
            },
            { term: t.tasks.attempts, value: `${task.attempts} / ${task.maxAttempts}` },
            ...(task.errorType ? [{ term: t.tasks.errorType, value: task.errorType }] : []),
          ]}
        />
        <TaskActions task={task} onRemove={onRemove} />
      </div>
    </>
  )
}

/** What the sheet says of the task's actions, or of the one it does not have. */
function noteOf(task: Task, t: Messages['tasks']): string | null {
  if (task.stopping) return t.stoppingNote
  if (task.stoppable) return t.stopNote
  if (task.status === 'running') return t.notStoppable
  return task.status === 'scheduled' ? t.scheduledNote : null
}

function TaskActions({ task, onRemove }: { task: Task; onRemove: (task: Task) => void }) {
  const t = useT().tasks
  const stop = useStopTask()
  const retry = useRetryTask()
  const note = noteOf(task, t)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {task.stoppable && (
          <Button
            variant="destructive"
            size="sm"
            disabled={task.stopping || stop.isPending}
            onClick={() => {
              stop.mutate(task, {
                onSuccess: () => toast.success(t.stopAsked),
                onError: () => toast.error(t.stopFailed),
              })
            }}
          >
            <SquareIcon /> {t.stop}
          </Button>
        )}
        {task.retryable && (
          <Button
            variant="outline"
            size="sm"
            disabled={retry.isPending}
            onClick={() => {
              retry.mutate(task, {
                onSuccess: () => toast.success(t.retried),
                onError: () => toast.error(t.retryFailed),
              })
            }}
          >
            <RotateCcwIcon /> {t.retry}
          </Button>
        )}
        {task.removable && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              onRemove(task)
            }}
          >
            <Trash2Icon /> {t.remove}
          </Button>
        )}
      </div>
      {note && <p className="m-0 text-[13px] text-muted-foreground">{note}</p>}
    </div>
  )
}
