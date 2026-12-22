import { describe, expect, it } from 'vitest'

import type { Task } from '@/lib/tasks'
import { fr } from '@/messages'
import { taskDuration, tasksQuery } from '@/tasks/tasks-query'

describe('tasksQuery', () => {
  it('sends the classes whose name on screen matches the search', () => {
    expect(tasksQuery({ q: ' VEILLE ' }, fr.jobs.names)).toMatchObject({
      search: 'VEILLE',
      names: ['RefreshWatchJob'],
      page: 1,
      perPage: 20,
    })
  })

  it('leaves out what the URL makes up', () => {
    const query = tasksQuery({ q: ' ', status: 'nope', queue: 'nope', page: '-3', size: '7' }, {})
    expect(query).toEqual({ status: undefined, queue: undefined, page: 1, perPage: 20 })
  })
})

describe('taskDuration', () => {
  const task = {
    status: 'running',
    startedAt: '2026-12-21T10:00:00.000Z',
    finishedAt: null,
  } as Task
  const now = Date.parse('2026-12-21T10:01:00.000Z')

  it('counts to now while running, to the end after, and nothing before the start', () => {
    expect(taskDuration(task, now)).toBe(60_000)
    const done = { ...task, status: 'done' as const, finishedAt: '2026-12-21T10:00:05.000Z' }
    expect(taskDuration(done, now)).toBe(5_000)
    expect(taskDuration({ ...task, status: 'queued', startedAt: null }, now)).toBeNull()
  })
})
