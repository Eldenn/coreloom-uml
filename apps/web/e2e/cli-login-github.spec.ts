// The page `coreloom-uml login --github` opens: the owner reads what the key is for, picks one
// repository and the identity of its commits, then approves or denies. Not connected, someone
// else's project and a GitHub that does not answer each say what to do; the ordinary login stays
// as it was; and the key is listed in the settings with its project and repository.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

import type { MockApi, MockReply } from './support/mock-api'
import { openWorkspace } from './support/workspace'

const CODE = 'ABCD-2345'
const PAGE = `/cli/login?code=${CODE}`
const LOGIN = `/cli/logins/${CODE}`
const REPOSITORIES = '/github/agent-connection/repositories'

const login = (github: unknown) => ({
  body: {
    userCode: CODE,
    client: 'laptop',
    status: 'pending',
    expiresAt: '2030-01-01T00:00:00.000Z',
    github,
  },
})
const storefront = { project: { id: 7, name: 'Storefront' } }
const refusal = (status: number, message: string): MockReply => ({
  status,
  body: { error: { message } },
})

async function open(page: Page, github: unknown, repositories: MockReply): Promise<MockApi> {
  const api = await openWorkspace(page, { flags: ['agent-github', 'agent-tools'] })
  api.on('GET', LOGIN, login(github)).on('GET', REPOSITORIES, () => repositories)
  await page.goto(PAGE)
  return api
}

/** Answers the approval with `reply` and keeps what was sent. */
function answered(api: MockApi, reply: MockReply): unknown[] {
  const sent: unknown[] = []
  api.on('PUT', LOGIN, (_url, request) => {
    sent.push(request.postDataJSON())
    return reply
  })
  return sent
}

const TWO: MockReply = {
  body: {
    data: [
      { id: 9001, owner: 'Acme', name: 'Shop' },
      { id: 9002, owner: 'Acme', name: 'Blog' },
    ],
  },
}

async function pick(page: Page, repository: string) {
  await page.getByRole('combobox', { name: 'Repository' }).click()
  await page.getByRole('option', { name: repository }).click()
}

async function expectNoViolation(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(axe.violations).toEqual([])
}

test('says what the key is for, and approves it for the repository picked', async ({ page }) => {
  const api = await open(page, storefront, TWO)
  const sent = answered(api, { body: { status: 'approved' } })
  await expect(page.getByText(CODE)).toBeVisible()
  await expect(page.getByText('Storefront')).toBeVisible()
  await expect(page.getByText(/in your name/).first()).toBeVisible()
  await expect(page.getByText(/If you did not start this request/)).toBeVisible()
  await expect(page.getByRole('switch')).toHaveCount(0)
  await expect(page.getByLabel('Name on commits')).toHaveValue('Ada Lovelace')
  await expect(page.getByLabel('Email on commits')).toHaveValue('ada@example.com')
  await expectNoViolation(page)

  // Nothing is picked for the owner, and nothing is sent without a repository.
  await page.getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByText('Choose a repository.')).toBeVisible()
  await page.getByLabel('Email on commits').fill('not an address')
  await pick(page, 'Acme/Shop')
  await page.getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByText('Enter a valid email address.')).toBeVisible()
  expect(sent).toEqual([])

  await page.getByLabel('Email on commits').fill('ada@commits.example')
  await page.getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByText('Command line connected')).toBeVisible()
  expect(sent).toEqual([
    {
      approved: true,
      github: { repositoryId: 9001, gitName: 'Ada Lovelace', gitEmail: 'ada@commits.example' },
    },
  ])
  await expectNoViolation(page)
  expect(api.unhandled).toEqual([])
})

test('reads in French, in the light theme, on a phone', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('theme', 'light')
    window.localStorage.setItem('locale', 'fr')
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, storefront, TWO)
  await expect(page.getByText('Laisser un agent agir sur GitHub')).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Dépôt' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expectNoViolation(page)
})

test('denies without a repository', async ({ page }) => {
  const api = await open(page, storefront, TWO)
  const sent = answered(api, { body: { status: 'denied' } })
  await page.getByRole('button', { name: 'Deny' }).click()
  await expect(page.getByText('Login denied')).toBeVisible()
  expect(sent).toEqual([{ approved: false }])
})

test('keeps what was typed when the approval is refused', async ({ page }) => {
  const api = await open(page, storefront, TWO)
  answered(api, refusal(422, 'Your GitHub connection does not reach this repository.'))
  await page.getByLabel('Name on commits').fill('Ada')
  await pick(page, 'Acme/Blog')
  await page.getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'does not reach' })).toBeVisible()
  await expect(page.getByLabel('Name on commits')).toHaveValue('Ada')
  await expect(page.getByRole('combobox', { name: 'Repository' })).toHaveText('Acme/Blog')
  await expectNoViolation(page)
})

test('keeps the form when the login can no longer be read as the tab comes back', async ({
  page,
}) => {
  await page.clock.install()
  const api = await open(page, storefront, TWO)
  await page.getByLabel('Name on commits').fill('Ada')
  // Past the time an answer counts as fresh, so coming back reads again.
  await page.clock.fastForward(60_000)
  api.on('GET', LOGIN, refusal(502, 'The server does not answer.'))
  const reads = (path: string) => api.calls.filter((call) => call === `GET ${path}`).length
  const before = reads(REPOSITORIES)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  // The repositories are read again: the page did see the tab come back.
  await expect.poll(() => reads(REPOSITORIES)).toBeGreaterThan(before)
  expect(reads(LOGIN)).toBe(1)
  await expect(page.getByLabel('Name on commits')).toHaveValue('Ada')
})

test('says how long a name and an email may be, in the language of the page', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('locale', 'fr'))
  const api = await open(page, storefront, TWO)
  const sent = answered(api, { body: { status: 'approved' } })
  await page.getByLabel('Nom sur les commits').fill('a'.repeat(256))
  await page.getByLabel('Email sur les commits').fill(`${'a'.repeat(250)}@example.com`)
  await page.getByRole('button', { name: 'Approuver' }).click()
  await expect(page.getByText('255 caractères au plus.')).toBeVisible()
  await expect(page.getByText('254 caractères au plus.')).toBeVisible()
  expect(sent).toEqual([])
})

test('links to the settings when GitHub is not connected', async ({ page }) => {
  await open(page, storefront, refusal(409, 'Connect GitHub for your agents first.'))
  await expect(page.getByText('GitHub is not connected', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open settings' })).toHaveAttribute(
    'href',
    '/settings#github-agents',
  )
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Deny' })).toBeVisible()
  await expectNoViolation(page)
})

test('says so when the connection reaches no repository', async ({ page }) => {
  await open(page, storefront, { body: { data: [] } })
  await expect(page.getByText('No repository to choose')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open settings' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0)
})

test('tries again when GitHub does not answer', async ({ page }) => {
  const api = await open(page, storefront, refusal(502, 'GitHub does not answer.'))
  const failed = page.getByRole('alert').filter({ hasText: 'GitHub does not answer.' })
  await expect(failed).toBeVisible()
  await expectNoViolation(page)
  api.on('GET', REPOSITORIES, TWO)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('combobox', { name: 'Repository' })).toBeVisible()
})

test('a project of another account can only be denied, and GitHub is not asked', async ({
  page,
}) => {
  const api = await open(page, { project: null }, TWO)
  await expect(page.getByText('Not one of your projects')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Deny' })).toBeVisible()
  expect(api.calls).not.toContain(`GET ${REPOSITORIES}`)
  await expectNoViolation(page)
})

test('an ordinary login asks for no repository', async ({ page }) => {
  const api = await open(page, null, TWO)
  const sent = answered(api, { body: { status: 'approved' } })
  await page.getByRole('switch', { name: 'Also allow writing' }).click()
  await page.getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByText('Command line connected')).toBeVisible()
  expect(sent).toEqual([{ approved: true, write: true }])
  expect(api.calls).not.toContain(`GET ${REPOSITORIES}`)
})

test('the settings list the key with its project and repository', async ({ page }) => {
  const api = await openWorkspace(page, { flags: ['agent-github', 'agent-tools'] })
  api.on('GET', '/account/api-tokens', {
    body: {
      data: [
        {
          id: 1,
          name: 'GitHub CLI on laptop',
          prefix: 'clu_',
          hint: 'wxyz',
          abilities: ['github'],
          createdAt: '2026-12-22T08:00:00.000Z',
          lastUsedAt: null,
          expiresAt: '2027-03-22T08:00:00.000Z',
          github: { ...storefront, repository: { owner: 'Acme', name: 'Shop' } },
        },
      ],
    },
  })
  await page.goto('/settings')
  const key = page.locator('[data-slot="api-key"]')
  await expect(key).toContainText('Project Storefront, repository Acme/Shop')
  await expect(key.getByRole('button', { name: /Revoke/ })).toBeVisible()

  // The form gives no such key: it needs a repository.
  await page.getByRole('button', { name: 'Create' }).first().click()
  await expect(page.getByRole('checkbox', { name: /Read/ })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /GitHub/ })).toHaveCount(0)
})
