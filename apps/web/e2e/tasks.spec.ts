// The admin's Tasks page: the search and the filters asked of the API, a running task stopped, the
// ticked ones deleted after a confirmation, and nothing of it for another account.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

import type { Task } from '../src/lib/tasks'
import { user } from './fixtures/code-graph'
import { openWorkspace } from './support/workspace'

const base: Task = {
  id: 'code-maps:7',
  queue: 'code-maps',
  name: 'ImportGithubCodeMapJob',
  status: 'running',
  stopping: false,
  queuedAt: '2026-12-21T10:00:00.000Z',
  runsAt: null,
  startedAt: '2026-12-21T10:00:05.000Z',
  finishedAt: null,
  attempts: 0,
  maxAttempts: 3,
  errorType: null,
  stoppable: true,
  retryable: false,
  removable: false,
}
const failed: Task = {
  ...base,
  id: 'default:12',
  queue: 'default',
  name: 'SendMailJob',
  status: 'failed',
  finishedAt: '2026-12-21T10:00:09.000Z',
  attempts: 5,
  maxAttempts: 5,
  errorType: 'TypeError',
  stoppable: false,
  retryable: true,
  removable: true,
}

async function openTasks(page: Page) {
  const state = { tasks: [base, failed], sent: [] as unknown[] }
  const api = await openWorkspace(page)
  api
    .on('GET', '/auth/me', { body: { user: { ...user, isAdmin: true } } })
    .on('GET', '/admin/jobs', { body: { jobs: [], hidden: 0 } })
    .on('GET', '/admin/tasks', () => ({
      body: {
        data: state.tasks,
        meta: { page: 1, perPage: 20, total: state.tasks.length, lastPage: 1 },
        truncated: false,
      },
    }))
    .on('POST', '/admin/tasks/stops', (_url, request) => {
      state.sent.push(request.postDataJSON())
      state.tasks = [{ ...base, stopping: true }, failed]
      return { body: {} }
    })
    .on('POST', '/admin/tasks/removals', (_url, request) => {
      state.sent.push(request.postDataJSON())
      state.tasks = [base]
      return { body: { removed: 1, refused: [] } }
    })
  return { api, state }
}

async function expectNoSeriousViolation(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(
    axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical'),
  ).toEqual([])
}

test('searches by the name on screen and filters by state', async ({ page }) => {
  const { api } = await openTasks(page)
  await page.goto('/tasks')
  await expect(page.getByRole('button', { name: 'Code map import from GitHub' })).toBeVisible()
  await expectNoSeriousViolation(page)

  await page.getByRole('searchbox', { name: 'Search by name or id' }).fill('tech watch')
  await expect(page).toHaveURL(/q=tech/)
  await expect
    .poll(() => api.calls.some((call) => /tasks\?.*RefreshWatchJob/.test(call)))
    .toBe(true)

  await page.getByRole('combobox', { name: 'Filter by state' }).click()
  await page.getByRole('option', { name: 'Failed' }).click()
  await expect.poll(() => api.calls.some((call) => call.includes('status=failed'))).toBe(true)
})

test('stops a running task from its sheet', async ({ page }) => {
  const { state } = await openTasks(page)
  await page.goto('/tasks')
  await page.getByRole('button', { name: 'Code map import from GitHub' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('button', { name: 'Delete' })).toHaveCount(0)
  await expectNoSeriousViolation(page)
  await sheet.getByRole('button', { name: 'Stop' }).click()
  await expect(sheet.getByText('Stopping…')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Stop' })).toBeDisabled()
  expect(state.sent).toEqual([{ id: base.id }])
})

test('deletes the ticked tasks after a confirmation', async ({ page }) => {
  const { state } = await openTasks(page)
  await page.goto('/tasks')
  // The running one cannot be ticked.
  await expect(page.getByRole('checkbox', { name: 'Select Code map import' })).toHaveCount(0)
  await page.getByRole('checkbox', { name: /Select every task/ }).click()
  await page.getByRole('button', { name: 'Delete 1' }).click()
  const dialog = page.getByRole('alertdialog')
  expect(state.sent).toEqual([])
  await dialog.getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('button', { name: 'Email' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Delete 1' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Tasks' })).toBeFocused()
  expect(state.sent).toEqual([{ ids: [failed.id] }])
})

test('another account is sent to its projects', async ({ page }) => {
  const api = await openWorkspace(page)
  await page.goto('/tasks')
  await expect(page).toHaveURL(/\/projects/)
  await expect(page.getByRole('link', { name: 'Tasks' })).toHaveCount(0)
  expect(api.calls.filter((call) => call.includes('/admin/'))).toEqual([])
})
