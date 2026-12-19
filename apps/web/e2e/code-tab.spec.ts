// The project's Code tab: with `code-graph` on, the code graph from the system level down, opened
// in place one level at a time, and a node's side panel; with it off, the tab as it was.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

import {
  ARCHITECTURE_ID,
  COMMIT,
  MAP_ID,
  PROJECT_ID,
  PROJECTS_MODULE,
  TRICKY_SENTENCE,
} from './fixtures/code-graph'
import { openWorkspace } from './support/workspace'

const CODE_TAB = `/projects/${String(PROJECT_ID)}?tab=code`
const EDITOR = `/architectures/${String(ARCHITECTURE_ID)}?diagram=901`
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

const SOURCE = `/code-maps/${String(MAP_ID)}/source`
/**
 * The reads of the old Code tab and of the conformance counts: the conformance, the suggestions,
 * a map's detail, its undocumented processes and its links to a diagram.
 */
const OLD_READS = new RegExp(
  `^GET (/projects/${String(PROJECT_ID)}/code-maps/conformance|/code-maps/${String(MAP_ID)}(/suggestions|/processes|/links.*)?)(\\?.*)?$`,
)
/** The code reviews the architecture editor reads for a view's findings. */
const CODE_REVIEWS = `GET /projects/${String(PROJECT_ID)}/code-reviews`
const LEVELS = `/code-maps/${String(MAP_ID)}/graph/nodes`
const WRITES = 'apps/api/app/projects/services/project-writes.ts'

/** The source route's answer: `text` as the lines from `from` on, of a 60-line file. */
function sourceAnswer(url: URL, text: string) {
  const from = Number(url.searchParams.get('from') ?? 1)
  return {
    body: {
      codeMapId: MAP_ID,
      path: url.searchParams.get('path'),
      commitSha: COMMIT,
      text,
      from,
      to: from + Math.max(0, text.replace(/\n$/, '').split('\n').length - 1),
      lineCount: 60,
      absence: null,
    },
  }
}

/** Selects a node from the keyboard, as the canvas's own keys do (Space). */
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
    // Nothing of the old screen is read: no conformance, suggestions, map detail or processes.
    expect(api.calls.filter((call) => OLD_READS.test(call))).toEqual([])
  })

  test('a search pick inside a closed application reads that application’s level', async ({
    page,
  }) => {
    const api = await openWorkspace(page, { flags: ['code-graph'] })
    await page.goto(CODE_TAB)
    await expect(node(page, 'api')).toBeVisible()
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByPlaceholder('Search by name or kind…').fill('code-maps')
    await page.keyboard.press('Enter')
    // The pick opens the application around the module and selects the module, in one handler:
    // both levels are read, neither request overwrites the other.
    await expect(node(page, 'code-maps')).toHaveAttribute('aria-pressed', 'true')
    await expect
      .poll(() => api.calls)
      .toEqual(
        expect.arrayContaining([
          `GET ${LEVELS}?key=${encodeURIComponent('app:apps/api')}`,
          `GET ${LEVELS}?key=${encodeURIComponent('domain:apps/api/app/code-maps')}`,
        ]),
      )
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

  test('reads a node’s code on demand with the panel’s header, and never keeps it', async ({
    page,
  }) => {
    const api = await openWorkspace(page, { flags: ['code-graph'] })
    const asked: { search: string; client: string | undefined }[] = []
    api.on('GET', SOURCE, (url, request) => {
      asked.push({ search: url.search, client: request.headers()['x-coreloom-client'] })
      return sourceAnswer(url, 'export async function createProject() {\n  return null\n}\n')
    })
    const showCode = async () => {
      await openPanel(page, 'Create a project')
      await page.getByRole('button', { name: `Show the code of ${WRITES}:12` }).click()
      await expect(page.getByText('export async function createProject() {')).toBeVisible()
    }
    await page.goto(CODE_TAB)
    await expand(page, 'api')
    await expand(page, 'Projects')
    await showCode()
    expect(asked).toEqual([
      { search: `?path=${encodeURIComponent(WRITES)}&from=2&to=201`, client: 'web' },
    ])
    await expect(page.getByText('Lines 2–4 of 60')).toBeVisible()
    // The panel open with code shown passes axe too.
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(axe.violations).toEqual([])
    // The path is never in the browser's address.
    expect(page.url()).not.toContain('project-writes')
    // Closed, then shown again: read again, since nothing of it was kept.
    await page.keyboard.press('Escape')
    await showCode()
    expect(asked).toHaveLength(2)
    expect(api.unhandled).toEqual([])
  })

  test('a busy read says so and is tried again only when asked', async ({ page }) => {
    const api = await openWorkspace(page, { flags: ['code-graph'] })
    let reads = 0
    api.on('GET', SOURCE, (url) => {
      reads += 1
      return reads === 1
        ? { status: 429, body: { error: { reason: 'busy' } } }
        : sourceAnswer(url, 'export async function createProject() {}\n')
    })
    await page.goto(CODE_TAB)
    await expand(page, 'api')
    await expand(page, 'Projects')
    await openPanel(page, 'Create a project')
    await page.getByRole('button', { name: `Show the code of ${WRITES}:12` }).click()
    const panel = page.getByRole('dialog', { name: 'Create a project' })
    await expect(
      panel.getByText(/Another file of yours is being read: one at a time/),
    ).toBeVisible()
    // No retry by itself, neither by the query nor by the HTTP client. A deliberate bound, not a
    // wait for something to happen: Ky's first retry of a 429 would come after 300 ms.
    await page.waitForTimeout(1500)
    expect(reads).toBe(1)
    await panel.getByRole('button', { name: 'Try again' }).click()
    await expect(panel.getByText('export async function createProject() {}')).toBeVisible()
    expect(reads).toBe(2)
  })

  test('shows invisible and direction-changing characters, and a huge line stays plain', async ({
    page,
  }) => {
    const api = await openWorkspace(page, { flags: ['code-graph'] })
    // CVE-2021-42574's early return, a GlassWorm-like run of variation selectors, then a line of
    // 512,000 characters (a minified file).
    const trojan =
      'if (isAdmin) {\u202E \u2066// Check if admin\u2069 \u2066 return\u200B;\nconst k = "a\uFE01\u{E0100}"\n'
    api.on('GET', SOURCE, (url) => sourceAnswer(url, `${trojan}${'x'.repeat(512_000)}\n`))
    await page.goto(CODE_TAB)
    await expand(page, 'api')
    await expand(page, 'Projects')
    await openPanel(page, 'Create a project')
    await page.getByRole('button', { name: `Show the code of ${WRITES}:12` }).click()
    const panel = page.getByRole('dialog', { name: 'Create a project' })
    await expect(
      panel.getByText(/This code holds 7 invisible or direction-changing characters/),
    ).toBeVisible()
    await expect(panel.getByText('Shown without colours', { exact: false })).toBeVisible()
    const code = panel.locator('[data-slot="code-viewer"] pre')
    await expect(code.locator('[data-hidden-char="U+202E"]')).toHaveText('⟨U+202E⟩')
    await expect(code.locator('[data-hidden-char="U+FE01"]')).toHaveText('⟨U+FE01⟩')
    await expect(code.locator('[data-hidden-char="U+E0100"]')).toHaveText('⟨U+E0100⟩')
    await expect(code.locator('[data-hidden-char]')).toHaveCount(7)
    // None of them reaches the DOM as itself.
    const drawn = await code.evaluate((element) => element.textContent)
    expect(drawn).not.toMatch(
      /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]|[\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}]/u,
    )
  })

  test('a pointer selects a node and opens its panel', async ({ page }) => {
    await openWorkspace(page, { flags: ['code-graph'] })
    await page.goto(CODE_TAB)
    await node(page, 'api').click()
    await expect(node(page, 'api')).toHaveAttribute('aria-pressed', 'true')
    await node(page, 'Postgres').dblclick()
    await expect(page.getByRole('dialog', { name: 'Postgres' })).toBeVisible()
  })

  test('a drag on a node does not pan the canvas, one on the background does', async ({ page }) => {
    await openWorkspace(page, { flags: ['code-graph'] })
    await page.goto(CODE_TAB)
    const viewport = page.locator('.react-flow__viewport')
    const transform = () => viewport.evaluate((element) => getComputedStyle(element).transform)
    await expect(node(page, 'Postgres')).toBeVisible()
    // The layout settles (and fits the view) first.
    await expect(page.locator('[data-slot="code-graph"]:not([aria-busy])')).toHaveCount(1)
    const drag = async (from: { x: number; y: number }) => {
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(from.x + 80, from.y + 60, { steps: 8 })
      await page.mouse.up()
    }
    const center = async () => {
      const box = await node(page, 'Postgres').boundingBox()
      if (!box) throw new Error('Postgres is not drawn')
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }

    // On a node: its buttons are CodeGraph's `nopan` targets, so the view stays.
    const atRest = await transform()
    await drag(await center())
    expect(await transform()).toBe(atRest)

    // On the background (a point of the canvas where nothing is drawn): the view pans.
    const empty = await page.evaluate(() => {
      const pane = document.querySelector('.react-flow__pane')
      const box = pane?.getBoundingClientRect()
      if (!pane || !box) return null
      for (let y = box.top + 20; y < box.bottom - 20; y += 20)
        for (let x = box.left + 20; x < box.right - 20; x += 20)
          if (document.elementFromPoint(x, y) === pane) return { x, y }
      return null
    })
    if (!empty) throw new Error('No empty place on the canvas')
    await drag(empty)
    await expect.poll(transform).not.toBe(atRest)

    // Touch (DevTools protocol): one finger on a node does not pan either.
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
    const finger = await center()
    const beforeTouch = await transform()
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] })
    for (let step = 1; step <= 8; step++)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: finger.x - step * 10, y: finger.y - step * 6 }],
      })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    expect(await transform()).toBe(beforeTouch)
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
    // The conformance is read, and its count shows beside the tab's name.
    expect(api.calls).toContain(`GET /projects/${String(PROJECT_ID)}/code-maps/conformance`)
    await expect(page.getByRole('tab', { name: /^Code/ })).toContainText('2')
  })

  test('the architecture editor reads the code reviews for a view’s findings', async ({ page }) => {
    const api = await openWorkspace(page)
    await page.goto(EDITOR)
    await expect(page.getByRole('region', { name: 'Platform' })).toBeVisible()
    await expect.poll(() => api.calls).toContain(CODE_REVIEWS)
  })
})

test.describe('the old views are gone with code-graph on', () => {
  test('no conformance count beside the Code tab, nor its read', async ({ page }) => {
    const api = await openWorkspace(page, { flags: ['code-graph'] })
    await page.goto(`/projects/${String(PROJECT_ID)}`)
    await expect(page.getByRole('tab', { name: 'Code', exact: true })).toBeVisible()
    await page.getByRole('tab', { name: 'Code', exact: true }).click()
    await expect(node(page, 'api')).toBeVisible()
    expect(api.calls.filter((call) => OLD_READS.test(call))).toEqual([])
  })

  test('the architecture editor reads no code review', async ({ page }) => {
    const api = await openWorkspace(page, { flags: ['code-graph'] })
    await page.goto(EDITOR)
    await expect(page.getByRole('region', { name: 'Platform' })).toBeVisible()
    // Bounded: the editor has settled (its view is drawn) and no review was asked for.
    await expect(page.getByRole('button', { name: 'Components', exact: true })).toBeVisible()
    expect(api.calls).not.toContain(CODE_REVIEWS)
  })
})
