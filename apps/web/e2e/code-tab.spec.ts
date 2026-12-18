// The project's Code tab: with `code-graph` on, the code graph from the system level down, opened
// in place one level at a time, and a node's side panel; with it off, the tab as it was.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

import { COMMIT, MAP_ID, PROJECT_ID, PROJECTS_MODULE, TRICKY_SENTENCE } from './fixtures/code-graph'
import { openWorkspace } from './support/workspace'

const CODE_TAB = `/projects/${String(PROJECT_ID)}?tab=code`
const OLD_VIEWS = [
  'Map',
  'Proposed diagrams',
  'Diagrams',
  'Conformance review',
  'Undocumented processes',
]

/** A node of the graph by the start of its accessible name (its label, then its kind…). */
function node(page: Page, label: string) {
  return page
    .getByRole('group', { name: 'Code graph of the project' })
    .getByRole('button', { name: new RegExp(`^${label}, `) })
}

/**
 * Selects a node from the keyboard, as the canvas's own keys do (Space). A pointer cannot reach a
 * node today: CodeGraph's React Flow wrapper sets `pointer-events: none` on every node (reported
 * upstream), so the specs drive the graph the way its keyboard users do.
 */
async function select(page: Page, label: string) {
  await node(page, label).focus()
  await page.keyboard.press('Space')
}

/** Selects a node, then expands it from the selected node's bar. */
async function expand(page: Page, label: string) {
  await select(page, label)
  await page.getByRole('button', { name: `Expand ${label}`, exact: true }).click()
}

/** Opens a node's side panel (Enter, as the canvas's keys say). */
async function openPanel(page: Page, label: string) {
  await node(page, label).focus()
  await page.keyboard.press('Enter')
}

test.describe('with code-graph on', () => {
  test('opens on the system level, then opens an application and a module in place', async ({
    page,
  }) => {
    const api = await openWorkspace(page, { flags: ['code-graph'] })
    await page.goto(CODE_TAB)

    // The system level: applications, the library, the worker, stores and outside services.
    for (const label of ['api', 'web', 'cli', 'uml', 'Queue worker', 'Postgres', 'Redis', 'E2B'])
      await expect(node(page, label)).toBeVisible()
    await expect(node(page, 'Projects')).toHaveCount(0)
    // The views that matched diagrams with the code are gone.
    for (const view of OLD_VIEWS)
      await expect(page.getByRole('tab', { name: view, exact: true })).toHaveCount(0)

    // An application opens in place: its modules, named by their texts where they have one.
    await expand(page, 'api')
    await expect(node(page, 'Projects')).toBeVisible()
    await expect(node(page, 'code-maps')).toBeVisible()
    expect(api.calls).toContain(`GET /code-maps/${String(MAP_ID)}/graph/nodes?key=app%3Aapps%2Fapi`)

    // A module opens in place too, its level read when it is selected.
    await expand(page, 'Projects')
    await expect(node(page, 'Project')).toBeVisible()
    await expect(node(page, 'Create a project')).toBeVisible()
    await expect(node(page, 'ProjectsController.index')).toBeVisible()
    expect(api.calls).toContain(
      `GET /code-maps/${String(MAP_ID)}/graph/nodes?key=${encodeURIComponent(PROJECTS_MODULE)}`,
    )

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(axe.violations).toEqual([])
    expect(api.unhandled).toEqual([])
  })

  test('keeps the layout per project and gives it back on the next visit', async ({ page }) => {
    await openWorkspace(page, { flags: ['code-graph'] })
    await page.goto(CODE_TAB)
    await expect(node(page, 'api')).toBeVisible()
    const key = `coreloom:code-graph-positions:${String(PROJECT_ID)}`
    const read = () =>
      page.evaluate(
        (entry) =>
          JSON.parse(window.localStorage.getItem(entry) ?? '{}') as Partial<
            Record<string, { x: number; y: number }>
          >,
        key,
      )
    const first = await read()
    const postgres = first['system:postgres']
    expect(postgres).toBeDefined()
    // The whole graph moved, say: the next visit puts it back where it was left.
    const shifted = Object.fromEntries(
      Object.entries(first).flatMap(([node, point]) =>
        point ? [[node, { x: point.x + 240, y: point.y + 120 }]] : [],
      ),
    )
    const moved = shifted['system:postgres'] ?? { x: 0, y: 0 }
    await page.evaluate(
      ([entry, value]) => {
        window.localStorage.setItem(entry, value)
      },
      [key, JSON.stringify(shifted)] as const,
    )
    await page.reload()
    await expect(node(page, 'api')).toBeVisible()
    await expect
      .poll(async () => {
        const point = (await read())['system:postgres']
        return point ? Math.hypot(point.x - moved.x, point.y - moved.y) : Infinity
      })
      .toBeLessThan(16)
  })

  test('the side panel shows a text as plain text, never Markdown or links', async ({ page }) => {
    await openWorkspace(page, { flags: ['code-graph'] })
    await page.goto(CODE_TAB)
    await expand(page, 'api')
    await openPanel(page, 'Projects')

    const panel = page.getByRole('dialog', { name: 'Projects' })
    await expect(panel).toBeVisible()
    const sentence = panel.getByTestId('code-node-sentence')
    await expect(sentence).toHaveText(TRICKY_SENTENCE)
    await expect(sentence.locator('a, strong, b, em')).toHaveCount(0)
    await expect(
      panel.locator('a[href*="evil.example"], a[href="https://example.com"]'),
    ).toHaveCount(0)
    await expect(panel.getByText(/Written by claude-sonnet-4-5/)).toBeVisible()
  })

  test('the owner rewrites a text, which then is theirs', async ({ page }) => {
    const api = await openWorkspace(page, { flags: ['code-graph'] })
    const patched: unknown[] = []
    api.on('PATCH', '/code-graph-texts/301', (_url, request) => {
      patched.push(request.postDataJSON())
      return { body: { text: { id: 301 } } }
    })
    await page.goto(CODE_TAB)
    await expand(page, 'api')
    await openPanel(page, 'Projects')
    const panel = page.getByRole('dialog', { name: 'Projects' })
    await panel.getByRole('button', { name: 'Edit' }).click()
    await panel.getByRole('textbox', { name: 'Name' }).fill('Projects and their owners')
    await panel
      .getByRole('textbox', { name: 'What it does' })
      .fill('Keeps the projects of each account.')
    await panel.getByRole('button', { name: 'Save' }).click()
    await expect(
      page.getByText('Saved. A later pass of the model will not replace it.'),
    ).toBeVisible()
    expect(patched).toEqual([
      { name: 'Projects and their owners', sentence: 'Keeps the projects of each account.' },
    ])
  })

  // TODO(#223, merge of feat/code-tab-api): turn `fixme` into `test` once `readCodeSource`
  // (src/lib/code-graph.ts) calls the route; until then the panel says the code cannot be shown.
  test.fixme('reads a node’s code on demand, at its line, and never keeps it', async ({ page }) => {
    const api = await openWorkspace(page, { flags: ['code-graph'] })
    const asked: string[] = []
    api.on('GET', `/code-maps/${String(MAP_ID)}/source`, (url) => {
      asked.push(url.search)
      return {
        body: {
          codeMapId: MAP_ID,
          path: url.searchParams.get('path'),
          commitSha: COMMIT,
          text: 'export async function createProject() {\n  return null\n}\n',
          from: 2,
          to: 4,
          lineCount: 60,
          absence: null,
        },
      }
    })
    const where = 'apps/api/app/projects/services/project-writes.ts:12'
    const showCode = async () => {
      await openPanel(page, 'Create a project')
      await page.getByRole('button', { name: `Show the code of ${where}` }).click()
      await expect(page.getByText('export async function createProject() {')).toBeVisible()
    }
    await page.goto(CODE_TAB)
    await expand(page, 'api')
    await expand(page, 'Projects')
    await showCode()
    expect(asked).toEqual([
      `?path=${encodeURIComponent('apps/api/app/projects/services/project-writes.ts')}&from=2&to=201`,
    ])
    // Closed, then shown again: read again, since nothing of it was kept.
    await page.keyboard.press('Escape')
    await showCode()
    expect(asked).toHaveLength(2)
  })

  test('a process lists its calls by name, never numbered, with links at the commit', async ({
    page,
  }) => {
    await openWorkspace(page, { flags: ['code-graph'] })
    await page.goto(CODE_TAB)
    await expand(page, 'api')
    await expand(page, 'Projects')
    await openPanel(page, 'Create a project')

    const panel = page.getByRole('dialog', { name: 'Create a project' })
    await expect(panel.getByText('POST /projects', { exact: true })).toBeVisible()
    await expect(panel.getByText(/sorted by name: the map does not hold the order/)).toBeVisible()
    await expect(panel.locator('ol')).toHaveCount(0)
    await expect(panel.getByText(/\bthen\b/i)).toHaveCount(0)
    await expect(panel.getByText('createProject', { exact: true })).toBeVisible()
    await expect(panel.getByText('Written for an earlier version of this code.')).toBeVisible()

    const github = panel.getByRole('link', {
      name: "apps/api/app/projects/services/project-writes.ts:12 on GitHub, at the map's commit",
    })
    await expect(github).toHaveAttribute(
      'href',
      `https://github.com/Eldenn/coreloom-uml/blob/${COMMIT}/apps/api/app/projects/services/project-writes.ts#L12`,
    )
  })
})

test.describe('the texts pass', () => {
  test('without a provider, it says why and where to choose one', async ({ page }) => {
    await openWorkspace(page, { flags: ['code-graph'] })
    await page.goto(CODE_TAB)
    const pass = page.getByRole('region', { name: 'Names and sentences' })
    await expect(pass.getByText(/Choose a provider in Settings to write them/)).toBeVisible()
    await expect(pass.getByRole('link', { name: 'Open Settings' })).toHaveAttribute(
      'href',
      '/settings',
    )
    await expect(pass.getByRole('button', { name: 'Write them' })).toHaveCount(0)
  })

  test('sends only what is missing or stale, with the provider of this browser', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'llm-provider',
        JSON.stringify({ kind: 'anthropic', model: 'claude-sonnet-4-5' }),
      )
    })
    const api = await openWorkspace(page, { flags: ['code-graph'] })
    const sent: unknown[] = []
    api.on('POST', `/code-maps/${String(MAP_ID)}/graph/texts`, (_url, request) => {
      sent.push(request.postDataJSON())
      return { body: { codeMapId: MAP_ID, written: [], skipped: 0 } }
    })
    await page.goto(CODE_TAB)
    const pass = page.getByRole('region', { name: 'Names and sentences' })
    await expect(
      pass.getByText(
        '7 modules and processes have no name and sentence, or the code changed since.',
      ),
    ).toBeVisible()
    await pass.getByRole('button', { name: 'Write them' }).click()
    await expect(page.getByText('Names and sentences written.')).toBeVisible()

    expect(sent).toEqual([
      {
        provider: { kind: 'anthropic', model: 'claude-sonnet-4-5' },
        locale: 'en',
        modules: [
          'domain:apps/api/app/architectures',
          'domain:apps/api/app/assistant',
          'domain:apps/api/app/auth',
          'domain:apps/api/app/code-maps',
          'domain:apps/api/app/model',
        ],
        // The one that is missing, then the stale one; never the module whose text is fresh.
        processes: ['route:apps/api GET /projects', 'route:apps/api POST /projects'],
      },
    ])
  })
})

test.describe('with code-graph off', () => {
  test('the Code tab is unchanged: the map and its five views, no graph', async ({ page }) => {
    const api = await openWorkspace(page)
    await page.goto(CODE_TAB)
    for (const view of OLD_VIEWS)
      await expect(page.getByRole('tab', { name: new RegExp(`^${view}`) })).toBeVisible()
    await expect(page.getByRole('group', { name: 'Code graph of the project' })).toHaveCount(0)
    expect(api.calls.filter((call) => call.includes('/graph'))).toEqual([])
    expect(api.unhandled).toEqual([])
  })
})
