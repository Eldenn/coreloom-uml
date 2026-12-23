// GitHub for the owner's agents: the settings connect it (what it allows is said first), show what
// is missing or broken, and end it; GitHub's callback page tells it from the code maps' connection;
// and the conventions attach the GitHub CLI, whose card says what is left to do.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, type Request, test } from '@playwright/test'

import type { GithubAgentConnection } from '../src/lib/github'
import { agentConfig, CONFIG_ID, githubCli } from './fixtures/agent-config'
import { PROJECT_ID } from './fixtures/code-graph'
import type { MockApi, MockReply } from './support/mock-api'
import { openWorkspace } from './support/workspace'

const FLAGS = ['agent-github', 'agent-tools']
const CONNECTION = '/github/agent-connection'
const START = `${CONNECTION}/start`
const SECTION = '/settings#github-agents'
const GITHUB = 'https://github.com/login/oauth/authorize?state=agent.sealed'

const connection = (over: Partial<GithubAgentConnection> = {}): MockReply => ({
  body: { available: true, login: 'ada', missingPermissions: [], problem: null, ...over },
})
const none = connection({ login: null })
/** What the server says of a stored connection once a flag is off or its encryption keys are gone. */
const unusable = connection({ available: false, missingPermissions: null, problem: 'unavailable' })
const refusal = (status: number, message: string): MockReply => ({
  status,
  body: { error: { message } },
})

const section = (page: Page) => page.getByRole('region', { name: 'GitHub for your agents' })

async function openSettings(page: Page, reply: MockReply, flags = FLAGS): Promise<MockApi> {
  const api = await openWorkspace(page, { flags })
  api.on('GET', CONNECTION, reply)
  await page.goto(SECTION)
  return api
}

/** Keeps the body of each `method path`, answered with `reply`. */
function sentTo(api: MockApi, method: string, path: string, reply: MockReply): unknown[] {
  const sent: unknown[] = []
  api.on(method, path, (_url: URL, request: Request) => {
    sent.push(request.postDataJSON())
    return reply
  })
  return sent
}

/** GitHub's pages, never reached: a blank one in their place. */
const stubGithub = (page: Page) =>
  page.route('https://github.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>GitHub</title>' }),
  )

const reads = (api: MockApi, path: string) =>
  api.calls.filter((call) => call.split('?')[0] === `GET ${path}`).length

async function expectNoViolation(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(axe.violations).toEqual([])
}

for (const theme of ['light', 'dark'] as const) {
  test(`every state of the section passes axe, ${theme}`, async ({ page }) => {
    await page.addInitScript((value) => window.localStorage.setItem('theme', value), theme)
    const api = await openSettings(page, none)
    await expect(section(page).getByRole('button', { name: 'Connect GitHub' })).toBeVisible()
    // The dark theme is the default, without an attribute.
    if (theme === 'light') await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    else await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'light')
    await expectNoViolation(page)
    const states: [MockReply, string][] = [
      [connection(), 'Connected to GitHub as ada'],
      [connection({ missingPermissions: ['issues:write'] }), 'Rights missing on GitHub'],
      [connection({ missingPermissions: null, problem: 'refused' }), 'Rights not checked'],
      [connection({ available: false, login: null }), 'No GitHub App on this server'],
    ]
    for (const [reply, text] of states) {
      api.on('GET', CONNECTION, reply)
      await page.reload()
      await expect(section(page).getByText(text)).toBeVisible()
      await expectNoViolation(page)
    }
  })
}

test.describe('the settings', () => {
  test('say what connecting allows, then leave for GitHub', async ({ page }) => {
    await stubGithub(page)
    const api = await openSettings(page, none)
    const sent = sentTo(api, 'POST', START, { body: { url: GITHUB } })
    const region = section(page)
    await expect(region).toBeInViewport()
    await expect(region).toBeFocused()
    await expect(region.getByText(/on that repository and in your name/)).toBeVisible()
    await expect(region.getByText(/push to any branch/)).toBeVisible()
    await expect(region.getByText(/keeps this authorization, encrypted/)).toBeVisible()
    await region.getByRole('button', { name: 'Connect GitHub' }).click()
    await page.waitForURL(GITHUB)
    expect(sent).toEqual([{ target: 'authorize', returnTo: SECTION }])
  })

  test('install the App where the agents work', async ({ page }) => {
    await stubGithub(page)
    const api = await openSettings(page, none)
    const sent = sentTo(api, 'POST', START, { body: { url: GITHUB } })
    await section(page).getByRole('button', { name: 'Install the GitHub App' }).click()
    await page.waitForURL(GITHUB)
    expect(sent).toEqual([{ target: 'install', returnTo: SECTION }])
  })

  test('say so when GitHub cannot be opened', async ({ page }) => {
    const api = await openSettings(page, none)
    api.on('POST', START, refusal(500, 'The server broke.'))
    await section(page).getByRole('button', { name: 'Connect GitHub' }).click()
    await expect(page.getByText('The server broke.')).toBeVisible()
    await expect(section(page).getByRole('button', { name: 'Connect GitHub' })).toBeEnabled()
  })

  test('show the account connected', async ({ page }) => {
    await openSettings(page, connection())
    const region = section(page)
    await expect(region.getByText('Connected to GitHub as ada')).toBeVisible()
    await expect(region.getByRole('button', { name: 'Add repositories' })).toBeVisible()
    await expect(region.getByRole('button', { name: 'Connect again' })).toBeVisible()
    await expect(region.getByRole('button', { name: 'Disconnect' })).toBeVisible()
    await expect(region.getByRole('alert')).toHaveCount(0)
  })

  test('list the rights missing, in plain words, and read them again', async ({ page }) => {
    const api = await openSettings(
      page,
      connection({ missingPermissions: ['contents:write', 'checks:read', 'other:write'] }),
    )
    const region = section(page)
    await expect(region.getByText(/Push code/)).toBeVisible()
    await expect(region.getByText(/Contents: Read and write/)).toBeVisible()
    await expect(region.getByText(/Checks: Read-only/)).toBeVisible()
    await expect(region.getByText('other:write')).toBeVisible()
    await expect(region.getByRole('link', { name: 'Open the App’s settings' })).toHaveAttribute(
      'href',
      'https://github.com/settings/apps',
    )
    await expect(region.getByRole('link', { name: 'Open your installations' })).toHaveAttribute(
      'href',
      'https://github.com/settings/installations',
    )
    api.on('GET', CONNECTION, connection())
    await region.getByRole('button', { name: 'Check again' }).click()
    await expect(region.getByText('Rights missing on GitHub')).toHaveCount(0)
  })

  for (const [problem, text] of [
    ['unreachable', /GitHub does not answer/],
    ['unavailable', /GitHub refuses the App of this server/],
    ['refused', /GitHub refuses this connection/],
  ] as const) {
    test(`keep a connection manageable while it is ${problem}`, async ({ page }) => {
      await openSettings(page, connection({ missingPermissions: null, problem }))
      const region = section(page)
      await expect(region.getByText('Connected to GitHub as ada')).toBeVisible()
      await expect(region.getByText(text)).toBeVisible()
      await expect(region.getByRole('button', { name: 'Check again' })).toBeVisible()
      await expect(region.getByRole('button', { name: 'Connect again' })).toBeVisible()
      await expect(region.getByRole('button', { name: 'Disconnect' })).toBeVisible()
    })
  }

  test('still end a connection once the server lost its GitHub App or its keys', async ({
    page,
  }) => {
    const api = await openSettings(page, unusable)
    const region = section(page)
    await expect(region.getByText('Connected to GitHub as ada')).toBeVisible()
    await expect(region.getByText(/its GitHub App or its encryption key is gone/)).toBeVisible()
    await expect(region.getByRole('button', { name: /Connect|Add repositories/ })).toHaveCount(0)
    // Without the keys, nothing can be read any more once the connection is gone.
    api.on('DELETE', CONNECTION, () => {
      api.on('GET', CONNECTION, refusal(503, 'Not configured.'))
      return { body: { revoked: false } }
    })
    await region.getByRole('button', { name: 'Disconnect' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
    await expect(region.getByText('GitHub did not confirm', { exact: true })).toBeVisible()
    await expect(region.getByText('Not available on this server')).toBeVisible()
    await expect(region.getByText('No GitHub App on this server')).toHaveCount(0)
    await expect(region.getByText('Connected to GitHub as ada')).toHaveCount(0)
    await expect(region).toBeFocused()
  })

  test('say what the server lacks', async ({ page }) => {
    const api = await openSettings(page, connection({ available: false, login: null }))
    const region = section(page)
    await expect(region.getByText('No GitHub App on this server')).toBeVisible()
    await expect(region.getByText(/GITHUB_APP_\*/)).toBeVisible()
    await expect(region.getByRole('button', { name: 'Connect GitHub' })).toHaveCount(0)
    api.on('GET', CONNECTION, refusal(503, 'Not configured.'))
    await page.reload()
    await expect(region.getByText('Not available on this server')).toBeVisible()
    // Asked once more by the reload, and not again: another try says the same, seconds later.
    expect(reads(api, CONNECTION)).toBe(2)
    await expect(region.getByText(/AGENT_SECRETS_ENCRYPTION_KEYS/)).toBeVisible()
    await expect(region.getByRole('button', { name: 'Disconnect' })).toHaveCount(0)
    await expectNoViolation(page)
  })

  test('wait for the answer, then offer another try when it fails', async ({ page }) => {
    const api = await openWorkspace(page, { flags: FLAGS })
    let answer: (() => void) | undefined
    const held = new Promise<void>((resolve) => {
      answer = resolve
    })
    api.on('GET', CONNECTION, async () => {
      await held
      return refusal(500, 'The server broke.')
    })
    await page.goto(SECTION)
    const region = section(page)
    await expect(region.getByText('Loading the GitHub connection…')).toBeVisible()
    answer?.()
    await expect(region.getByRole('alert')).toContainText('The server broke.')
    await expectNoViolation(page)
    api.on('GET', CONNECTION, connection())
    await region.getByRole('button', { name: 'Try again' }).click()
    await expect(region.getByText('Connected to GitHub as ada')).toBeVisible()
  })

  for (const flags of [['agent-tools'], ['agent-github']]) {
    test(`show and end a stored connection with only ${flags.join()} on`, async ({ page }) => {
      const api = await openSettings(page, unusable, flags)
      const region = section(page)
      await expect(region).toBeInViewport()
      await expect(region.getByText('Connected to GitHub as ada')).toBeVisible()
      await expect(region.getByText(/can no longer use GitHub here/)).toBeVisible()
      await expect(region.getByText(/still keeps your authorization/)).toBeVisible()
      await expect(region.getByRole('button')).toHaveText(['Disconnect'])
      await expectNoViolation(page)
      api.on('DELETE', CONNECTION, () => {
        api.on('GET', CONNECTION, connection({ available: false, login: null }))
        return { body: { revoked: true } }
      })
      await region.getByRole('button', { name: 'Disconnect' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
      await expect(page.getByText('GitHub disconnected.')).toBeVisible()
      await expect(region).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeFocused()
    })
  }

  test('keep saying that GitHub did not confirm, with the flags off', async ({ page }) => {
    const api = await openSettings(page, unusable, [])
    api.on('DELETE', CONNECTION, () => {
      api.on('GET', CONNECTION, connection({ available: false, login: null }))
      return { body: { revoked: false } }
    })
    const region = section(page)
    await region.getByRole('button', { name: 'Disconnect' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
    await expect(region.getByRole('alert')).toContainText('GitHub did not confirm')
    await expect(region.getByText('Connected to GitHub as ada')).toHaveCount(0)
    await expect(region).toBeFocused()
  })

  test('never show the section with a flag off and nothing stored', async ({ page }) => {
    // Seen by the page itself: a flash would be gone before an assertion looks.
    await page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.getElementById('github-agents'))
          document.documentElement.dataset.flashed = 'yes'
      }).observe(document, { childList: true, subtree: true })
    })
    const api = await openWorkspace(page, { flags: ['agent-tools'] })
    let answer: (() => void) | undefined
    const held = new Promise<void>((resolve) => {
      answer = resolve
    })
    api.on('GET', CONNECTION, async () => {
      await held
      return connection({ available: false, login: null })
    })
    await page.goto(SECTION)
    await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible()
    await expect.poll(() => reads(api, CONNECTION)).toBe(1)
    await expect(section(page)).toHaveCount(0)
    const answered = page.waitForResponse((response) => response.url().endsWith(CONNECTION))
    answer?.()
    await (await answered).finished()
    await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible()
    await expect(section(page)).toHaveCount(0)
    await expect(page.locator('html')).not.toHaveAttribute('data-flashed')
  })

  test('read in French, on a phone', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('locale', 'fr'))
    await page.setViewportSize({ width: 390, height: 844 })
    await openSettings(page, connection({ missingPermissions: ['pull_requests:write'] }))
    const region = page.getByRole('region', { name: 'GitHub pour vos agents' })
    await expect(region.getByText('Connecté à GitHub en tant que ada')).toBeVisible()
    await expect(region.getByText(/Pull requests: Read and write/)).toBeVisible()
    await region.getByRole('button', { name: 'Déconnecter' }).click()
    await expect(page.getByRole('alertdialog')).toContainText(
      'peut aussi mettre fin à la connexion GitHub de vos cartes de code',
    )
    await expectNoViolation(page)
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBe(0)
  })
})

test.describe('disconnecting', () => {
  test('says what ends, and does nothing when cancelled', async ({ page }) => {
    const api = await openSettings(page, connection())
    const button = section(page).getByRole('button', { name: 'Disconnect' })
    await button.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('lose access to GitHub at once')
    await expect(dialog).toContainText('keys are deleted')
    await expect(dialog).toContainText('may also end the GitHub connection of your code maps')
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(button).toBeFocused()
    expect(api.calls).not.toContain(`DELETE ${CONNECTION}`)
  })

  test('ends the connection and reads again what depended on it', async ({ page }) => {
    const api = await openSettings(page, connection())
    await expect(section(page).getByText('Connected to GitHub as ada')).toBeVisible()
    api.on('DELETE', CONNECTION, () => {
      api.on('GET', CONNECTION, none)
      return { body: { revoked: true } }
    })
    const keys = reads(api, '/account/api-tokens')
    await section(page).getByRole('button', { name: 'Disconnect' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
    await expect(page.getByText('GitHub disconnected.')).toBeVisible()
    await expect(section(page).getByRole('button', { name: 'Connect GitHub' })).toBeVisible()
    await expect(section(page)).toBeFocused()
    await expect.poll(() => reads(api, '/account/api-tokens')).toBeGreaterThan(keys)
    await expect(section(page).getByRole('link', { name: 'authorized Apps' })).toHaveCount(0)
  })

  test("reads the code maps' connection again", async ({ page }) => {
    const MAPS = '/github/connection'
    const api = await openWorkspace(page, { flags: FLAGS })
    api
      .on('GET', CONNECTION, connection())
      .on('GET', MAPS, { body: { available: true, login: 'ada', repositories: [] } })
      .on('DELETE', CONNECTION, { body: { revoked: true } })
    // Time stands still: an answer never goes stale by itself, only when it is invalidated.
    await page.clock.setFixedTime(new Date('2026-12-22T09:00:00Z'))
    await page.goto(`/projects/${String(PROJECT_ID)}?tab=code`)
    const addMap = page.getByRole('button', { name: 'Add a map' })
    await addMap.click()
    await expect(page.getByText(/Connected to GitHub as ada/)).toBeVisible()
    await page.keyboard.press('Escape')
    await addMap.click()
    await expect(page.getByText(/Connected to GitHub as ada/)).toBeVisible()
    expect(reads(api, MAPS)).toBe(1)
    await page.keyboard.press('Escape')

    await page.getByRole('link', { name: 'Settings' }).click()
    await section(page).getByRole('button', { name: 'Disconnect' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
    await expect(page.getByText('GitHub disconnected.')).toBeVisible()
    await page.goBack()
    await addMap.click()
    await expect.poll(() => reads(api, MAPS)).toBe(2)
  })

  test('sends the owner to GitHub when it did not confirm', async ({ page }) => {
    const api = await openSettings(page, connection())
    api.on('DELETE', CONNECTION, () => {
      api.on('GET', CONNECTION, none)
      return { body: { revoked: false } }
    })
    await section(page).getByRole('button', { name: 'Disconnect' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
    const warning = section(page).getByRole('alert')
    await expect(warning).toContainText('GitHub did not confirm')
    await expect(warning).not.toContainText(/still have access/)
    await expect(warning.getByRole('link')).toHaveAttribute(
      'href',
      'https://github.com/settings/apps/authorizations',
    )
    await expectNoViolation(page)
  })

  test('keeps the connection shown when the server refuses', async ({ page }) => {
    const api = await openSettings(page, connection())
    api.on('DELETE', CONNECTION, refusal(500, 'The server broke.'))
    await section(page).getByRole('button', { name: 'Disconnect' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
    await expect(page.getByText('The server broke.')).toBeVisible()
    await expect(section(page).getByRole('button', { name: 'Disconnect' })).toBeFocused()
    await expect(section(page).getByText('Connected to GitHub as ada')).toBeVisible()
  })
})

test.describe("GitHub's callback page", () => {
  const MAPS = '/github/connection'

  test('hands an agent state to the agents route, and goes back to the section', async ({
    page,
  }) => {
    const api = await openWorkspace(page, { flags: FLAGS })
    api.on('GET', CONNECTION, connection())
    const sent = sentTo(api, 'POST', CONNECTION, {
      body: {
        available: true,
        login: 'ada',
        missingPermissions: [],
        problem: null,
        returnTo: SECTION,
      },
    })
    await page.goto('/github/callback?code=abc&state=agent.sealed')
    await page.waitForURL(`**${SECTION}`)
    await expect(section(page).getByText('Connected to GitHub as ada')).toBeVisible()
    await expect(section(page)).toBeInViewport()
    expect(sent).toEqual([{ code: 'abc', state: 'agent.sealed' }])
    expect(api.calls).not.toContain(`POST ${MAPS}`)
  })

  test('hands any other state to the code maps route', async ({ page }) => {
    const api = await openWorkspace(page, { flags: FLAGS })
    const sent = sentTo(api, 'POST', MAPS, {
      body: { available: true, login: 'ada', repositories: [], returnTo: '/projects' },
    })
    await page.goto('/github/callback?code=abc&state=sealed')
    await page.waitForURL('**/projects')
    expect(sent).toEqual([{ code: 'abc', state: 'sealed' }])
    expect(api.calls).not.toContain(`POST ${CONNECTION}`)
  })

  for (const [name, search, path, body] of [
    [
      'the agents connection',
      'setup_action=install&state=agent.sealed',
      START,
      { target: 'authorize', state: 'agent.sealed' },
    ],
    [
      'the code maps connection',
      'setup_action=install&state=sealed',
      `${MAPS}/start`,
      { target: 'authorize', state: 'sealed' },
    ],
    [
      'the code maps connection without a state',
      'setup_action=update',
      `${MAPS}/start`,
      { target: 'authorize' },
    ],
  ] as const) {
    test(`carries on ${name} after an installation`, async ({ page }) => {
      await stubGithub(page)
      const api = await openWorkspace(page, { flags: FLAGS })
      const sent = sentTo(api, 'POST', path, { body: { url: GITHUB } })
      await page.goto(`/github/callback?installation_id=5&${search}`)
      await page.waitForURL(GITHUB)
      expect(sent).toEqual([body])
    })
  }

  for (const [codeMaps, name] of [
    [false, 'comes back to the section after a changed installation, without code maps'],
    [true, 'authorizes the code maps after a changed installation, with both flags on'],
  ] as const) {
    test(name, async ({ page }) => {
      await stubGithub(page)
      const api = await openWorkspace(page, { flags: FLAGS })
      const flags = { 'code-maps': codeMaps, 'agent-github': true, 'agent-tools': true }
      let release: (() => void) | undefined
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      api
        .on('GET', CONNECTION, connection())
        .on('GET', '/features', async () => {
          await held
          return { body: { flags } }
        })
        .on('POST', `${MAPS}/start`, { body: { url: GITHUB } })
      const posts = () => api.calls.filter((call) => call.startsWith('POST '))
      await page.goto('/projects')
      await page.goto('/github/callback?installation_id=5&setup_action=update')
      await expect(page.getByText('Connecting GitHub…')).toBeVisible()
      expect(posts()).toEqual([])
      release?.()
      if (codeMaps) {
        await page.waitForURL(GITHUB)
        expect(posts()).toEqual([`POST ${MAPS}/start`])
        return
      }
      await expect(section(page).getByText('Connected to GitHub as ada')).toBeVisible()
      expect(new URL(page.url()).pathname + new URL(page.url()).hash).toBe(SECTION)
      expect(posts()).toEqual([])
      expect(reads(api, CONNECTION)).toBe(1)
      await page.goBack()
      await page.waitForURL('**/projects')
    })
  }

  test('keeps no used code or state after a failure for the agents', async ({ page }) => {
    const api = await openWorkspace(page, { flags: FLAGS })
    api.on('POST', CONNECTION, refusal(422, 'GitHub refused the connection. Try again.'))
    await page.goto('/projects')
    await page.goto('/github/callback?code=abc&state=agent.sealed')
    await expect(page.getByRole('alert')).toContainText('GitHub refused the connection.')
    await expect(page).not.toHaveURL(/abc|sealed/)
    await expect(page.getByRole('link', { name: 'Back to settings' })).toBeVisible()
    // Read again, the page sends nothing and still speaks of the agents' connection.
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('Start again from Settings')
    expect(api.calls.filter((call) => call === `POST ${CONNECTION}`)).toHaveLength(1)
    await page.goBack()
    await page.waitForURL('**/projects')
  })

  test('leaves the address of a failed code maps connection as it was', async ({ page }) => {
    const api = await openWorkspace(page, { flags: FLAGS })
    api.on('POST', MAPS, refusal(422, 'GitHub refused the connection. Try again.'))
    await page.goto('/github/callback?code=abc&state=sealed')
    await expect(page.getByRole('alert')).toContainText('GitHub refused the connection.')
    await expect(page).toHaveURL(/code=abc&state=sealed/)
  })

  test('sends back to the section when the connection fails', async ({ page }) => {
    const api = await openWorkspace(page, { flags: FLAGS })
    api
      .on('POST', CONNECTION, refusal(422, 'GitHub refused the connection. Try again.'))
      .on('GET', CONNECTION, none)
    await page.goto('/github/callback?code=abc&state=agent.sealed')
    await expect(page.getByRole('alert')).toContainText('GitHub refused the connection.')
    await expectNoViolation(page)
    await page.getByRole('link', { name: 'Back to settings' }).click()
    await expect(section(page)).toBeInViewport()
  })

  test('says so when GitHub sent no code', async ({ page }) => {
    await openWorkspace(page, { flags: FLAGS })
    await page.goto('/github/callback?error=access_denied&state=agent.sealed')
    await expect(page.getByRole('alert')).toContainText('Start again from Settings')
  })
})

test.describe('the conventions', () => {
  async function openTools(page: Page, tools = [githubCli], flags = FLAGS, reply = none) {
    const api = await openWorkspace(page, { flags: [...flags, 'agent-roles'] })
    api
      .on('GET', `/agent-configs/${String(CONFIG_ID)}`, {
        body: { config: agentConfig(tools), impacts: [] },
      })
      .on('GET', '/rule-packs', { body: { packs: [] } })
      .on('GET', '/tools', {
        body: { data: [], meta: { page: 1, perPage: 20, total: 0, lastPage: 1 } },
      })
      .on('GET', CONNECTION, reply)
    await page.goto(`/agent-configs/${String(CONFIG_ID)}?section=tools`)
    return api
  }
  const card = (page: Page) => page.locator('[data-slot="item"]').filter({ hasText: 'github-cli' })

  test('attach the GitHub CLI from the picker', async ({ page }) => {
    const api = await openTools(page, [])
    const sent = sentTo(api, 'POST', `/agent-configs/${String(CONFIG_ID)}/tools`, {
      body: { tool: githubCli, impact: [] },
    })
    await page.getByRole('button', { name: 'Add from the catalog' }).click()
    await expect(page.getByRole('option', { name: /Coreloom UML/ })).toBeVisible()
    await page.getByRole('combobox').fill('github')
    const option = page.getByRole('option', { name: /GitHub CLI/ })
    await expect(option).toContainText('Command line tool')
    await expect(page.getByRole('option', { name: /Coreloom UML/ })).toHaveCount(0)
    await expectNoViolation(page)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(page.getByText('GitHub CLI added.')).toBeVisible()
    expect(sent).toEqual([{ builtin: 'github-cli' }])
  })

  test('say what is missing when the server refuses the GitHub CLI', async ({ page }) => {
    const api = await openTools(page, [])
    api.on(
      'POST',
      `/agent-configs/${String(CONFIG_ID)}/tools`,
      refusal(422, 'Set API_URL on this instance first.'),
    )
    await page.getByRole('button', { name: 'Add from the catalog' }).click()
    await page.getByRole('option', { name: /GitHub CLI/ }).click()
    await expect(page.getByText('Set API_URL on this instance first.')).toBeVisible()
  })

  test('do not offer it while the flag is off', async ({ page }) => {
    const api = await openTools(page, [], ['agent-tools'])
    await page.getByRole('button', { name: 'Add from the catalog' }).click()
    await expect(page.getByRole('option', { name: /Coreloom UML/ })).toBeVisible()
    await expect(page.getByRole('option', { name: /GitHub CLI/ })).toHaveCount(0)
    expect(reads(api, CONNECTION)).toBe(0)
  })

  test('tell the owner to connect GitHub, and what to run in the container', async ({ page }) => {
    await openTools(page)
    await expect(card(page).getByText('GitHub is not connected')).toBeVisible()
    await expect(card(page).getByText('coreloom-uml pull')).toBeVisible()
    await expect(card(page).getByText('coreloom-uml login --github')).toBeVisible()
    await expect(card(page).getByText(/90 days/)).toBeVisible()
    await expectNoViolation(page)
    await card(page).getByRole('link', { name: 'Connect GitHub in Settings' }).click()
    await expect(section(page)).toBeFocused()
    await expect(section(page)).toBeInViewport()
  })

  test('show the account the GitHub CLI acts for', async ({ page }) => {
    await openTools(page, [githubCli], FLAGS, connection())
    await expect(card(page).getByText('Connected to GitHub as ada')).toBeVisible()
    await expect(card(page).getByRole('link')).toHaveCount(0)
  })

  test('warn, before generating, that the container may not reach the instance', async ({
    page,
  }) => {
    const api = await openTools(page, [githubCli], FLAGS, connection({ localhostOnly: true }))
    await expect(card(page).getByText(/HOST=0\.0\.0\.0/)).toBeVisible()
    await expect(card(page).getByText(/opens the whole API to your local network/)).toBeVisible()
    await expectNoViolation(page)
    api.on('GET', CONNECTION, connection())
    await page.reload()
    await expect(card(page).getByText('Connected to GitHub as ada')).toBeVisible()
    await expect(card(page).getByText(/HOST=0\.0\.0\.0/)).toHaveCount(0)
  })

  test('send to the settings when rights are missing', async ({ page }) => {
    await openTools(page, [githubCli], FLAGS, connection({ missingPermissions: ['issues:write'] }))
    await expect(card(page).getByText(/needs your attention/)).toBeVisible()
    await expect(card(page).getByRole('link', { name: 'Open settings' })).toBeVisible()
  })

  test('send to the settings, to end it, a connection the server cannot use', async ({ page }) => {
    await openTools(page, [githubCli], FLAGS, unusable)
    await expect(card(page).getByText(/as ada, but it needs your attention/)).toBeVisible()
    await expect(card(page).getByRole('link', { name: 'Open settings' })).toBeVisible()
    await expect(card(page).getByText('GitHub is not connected')).toHaveCount(0)
  })

  test('offer another try when the connection cannot be read', async ({ page }) => {
    const api = await openTools(page, [githubCli], FLAGS, refusal(500, 'The server broke.'))
    await expect(card(page).getByText(/could not be loaded/)).toBeVisible()
    api.on('GET', CONNECTION, connection())
    await card(page).getByRole('button', { name: 'Try again' }).click()
    await expect(card(page).getByText('Connected to GitHub as ada')).toBeVisible()
  })

  test('offer no useless try when the server cannot keep a connection', async ({ page }) => {
    await openTools(page, [githubCli], FLAGS, refusal(503, 'Not configured.'))
    await expect(card(page).getByText('Not available on this server')).toBeVisible()
    await expect(card(page).getByRole('button', { name: 'Try again' })).toHaveCount(0)
  })

  test('say that nothing enforces a limit on a command line tool', async ({ page }) => {
    await openTools(page)
    await page.getByRole('button', { name: 'Agent roles' }).click()
    await page.getByRole('button', { name: 'Write a role' }).click()
    await expect(page.getByRole('dialog')).toContainText(
      'A limit on a command line tool (GitHub CLI) is only an instruction to the agent',
    )
    await expectNoViolation(page)
  })
})
