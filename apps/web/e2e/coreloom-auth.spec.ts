// Signing in and out of an instance that leaves accounts to Coreloom Auth, and the password form of
// one that does not.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

import { user } from './fixtures/code-graph'
import { API_PREFIX, installMockApi, MockApi } from './support/mock-api'

const LINK = { name: 'Continue with your Coreloom account' }

async function openSignedOut(page: Page, coreloomAuth: boolean, path: string): Promise<MockApi> {
  const api = new MockApi()
  api
    .on('GET', '/auth/me', { status: 401, body: { errors: [{ message: 'Unauthorized' }] } })
    .on('GET', '/auth/options', { body: { registrationEnabled: false, coreloomAuth } })
  await installMockApi(page, api)
  await page.goto(path)
  return api
}

test('leaves for Coreloom Auth, then comes back to the page people wanted', async ({ page }) => {
  await openSignedOut(page, true, '/projects?new=true')
  await expect(page.getByRole('link', LINK)).toHaveAttribute(
    'href',
    new RegExp(`${API_PREFIX}/auth/login\\?return_to=%2Fprojects%3Fnew%3Dtrue$`),
  )
  await expect(page.getByLabel('Password')).toHaveCount(0)
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(violations).toEqual([])
})

test('says why nobody signed in', async ({ page }) => {
  await openSignedOut(page, true, '/projects?auth_error=cancelled')
  await expect(page.getByRole('alert')).toHaveText('The sign-in was cancelled.')
  await expect(page.getByRole('link', LINK)).toHaveAttribute('href', /return_to=%2Fprojects$/)
})

test('keeps the password form elsewhere', async ({ page }) => {
  await openSignedOut(page, false, '/projects')
  await expect(page.getByLabel('Password')).toBeVisible()
  await expect(page.getByRole('link', LINK)).toHaveCount(0)
})

test('signs out of the other apps too, and shows no password to change', async ({ page }) => {
  const elsewhere = 'http://auth.coreloom.test/oidc/session/end'
  await page.route(elsewhere, (route) => route.fulfill({ body: 'Signed out everywhere' }))
  const api = await openSignedOut(page, true, 'about:blank')
  api
    .on('GET', '/auth/me', { body: { user } })
    .on('GET', '/features', { body: { flags: {} } })
    .on('POST', '/auth/logout', { body: { redirectTo: elsewhere } })
  await page.goto('/settings')
  await expect(page.getByText('Coreloom Auth manages your email and your password')).toBeVisible()
  await expect(page.getByLabel('Email')).toBeDisabled()
  await expect(page.getByLabel('Current password')).toHaveCount(0)

  await page.getByRole('button', { name: user.email }).click()
  await page.getByRole('menuitem', { name: 'Log out' }).click()
  await expect(page.getByText('Signed out everywhere')).toBeVisible()
})
