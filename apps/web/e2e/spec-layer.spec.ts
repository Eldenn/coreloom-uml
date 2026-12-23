// The specification layer of the Code tab (behind `requirement-verdicts` and `code-graph`, with
// `design-records` and `code-maps`): the requirements beside the graph, the whole graph coloured
// by verdict with the nodes no requirement covers in their own state (said in words in the graph
// and the list view), a requirement shown on the graph, its evidence in the code panel at the
// map's commit only, a node linked by choosing it in the graph, and nothing of it while the flag
// is off.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

import type { RequirementCodeLink, RequirementVerdict } from '../src/lib/requirement-verdicts'
import { MAP_ID, overview, PROJECT_ID, projectsLevel, STORE_ROUTE } from './fixtures/code-graph'
import { estimate, link, PROVIDER, requirements } from './fixtures/requirement-verdicts'
import {
  AUTH_MODULE,
  EVIDENCE_PATH,
  IMPORT_TIMEOUT,
  OWNER_ONLY,
  PROJECT_TABLE,
  specLinks,
  specVerdicts,
  WEBHOOK_SECRET,
} from './fixtures/spec-layer'
import type { MockApi, MockReply } from './support/mock-api'
import { openWorkspace } from './support/workspace'

const CODE_TAB = `/projects/${String(PROJECT_ID)}?tab=code`
const LINKS = `/projects/${String(PROJECT_ID)}/requirement-code-links`
const VERDICTS = `/projects/${String(PROJECT_ID)}/requirement-verdicts`
const REQUIREMENTS = `/projects/${String(PROJECT_ID)}/requirements`
const LEVELS = `/code-maps/${String(MAP_ID)}/graph/nodes`
const SOURCE = `/code-maps/${String(MAP_ID)}/source`
const LAYER_FLAGS = ['code-graph', 'requirement-verdicts', 'design-records']

const paginated = <T>(data: readonly T[]) => ({
  data,
  meta: { page: 1, perPage: 100, total: data.length, lastPage: 1 },
})

interface State {
  links: RequirementCodeLink[]
  verdicts: RequirementVerdict[]
}

/** The workspace with the layer's reads answered from `state`, changed by the screen's writes. */
async function openLayer(page: Page, flags: readonly string[], state: State): Promise<MockApi> {
  const api = await openWorkspace(page, { flags })
  api
    .on('GET', REQUIREMENTS, { body: paginated(requirements) })
    .on('GET', LINKS, () => ({ body: { codeMapId: MAP_ID, links: state.links } }))
    .on('GET', VERDICTS, () => ({ body: { verdicts: state.verdicts } }))
    .on('GET', LEVELS, levelReply)
  return api
}

/**
 * A node's level: the projects module's with a link between the two nodes of "Only the owner…",
 * any other node's as the workspace builds it.
 */
function levelReply(url: URL): MockReply {
  const key = url.searchParams.get('key')
  if (key === projectsLevel.node?.key)
    return {
      body: {
        ...projectsLevel,
        edges: [
          ...projectsLevel.edges,
          { from: STORE_ROUTE, to: PROJECT_TABLE, kind: 'stores', count: 1 },
        ],
      },
    }
  const found = overview.nodes.find((item) => item.key === key)
  if (!found) return { status: 404, body: { error: { message: 'Not mocked' } } }
  return {
    body: {
      codeMapId: MAP_ID,
      element: null,
      node: found,
      children: overview.nodes.filter((item) => item.parent === key),
      processes: [],
      edges: [],
      truncated: false,
    },
  }
}

function graph(page: Page) {
  return page.getByRole('group', { name: 'Code graph of the project' })
}

/** A node of the graph by the start of its accessible name (its label, then its kind…). */
function node(page: Page, label: string) {
  return graph(page).getByRole('button', { name: new RegExp(`^${label}, `) })
}

function requirementButton(page: Page, statement: string) {
  return page
    .getByRole('list', { name: 'Requirements of the project' })
    .getByRole('button', { name: new RegExp(statement.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
}

async function expectNoViolation(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(axe.violations).toEqual([])
}

test('with requirement-verdicts off, the Code tab has no specification layer', async ({ page }) => {
  const api = await openLayer(page, ['code-graph', 'design-records'], {
    links: specLinks(),
    verdicts: specVerdicts(),
  })
  await page.goto(CODE_TAB)
  await expect(node(page, 'api')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Requirements', exact: true })).toHaveCount(0)
  await expect(node(page, 'auth')).toHaveCount(0)
  await expect(graph(page).getByRole('button', { name: /status / })).toHaveCount(0)
  expect(api.calls.filter((call) => call.includes('requirement'))).toEqual([])
})

test('the whole graph is coloured by verdict, with uncovered nodes in their own state', async ({
  page,
}) => {
  const api = await openLayer(page, LAYER_FLAGS, { links: specLinks(), verdicts: specVerdicts() })
  await page.goto(CODE_TAB)

  // Each requirement in the list, with its state in words.
  await expect(requirementButton(page, OWNER_ONLY.statement)).toContainText('Not met')
  await expect(requirementButton(page, IMPORT_TIMEOUT.statement)).toContainText('Met')
  await expect(requirementButton(page, WEBHOOK_SECRET.statement)).toContainText('Not covered')

  // The api holds a module touched by a not met and a met requirement: not met wins.
  await expect(node(page, 'api')).toHaveAccessibleName(/status Not met/)
  await expect(node(page, 'web')).toHaveAccessibleName(/status Not covered/)
  await expect(node(page, 'Postgres')).toHaveAccessibleName(/status Not covered/)
  await node(page, 'api').focus()
  await page.keyboard.press('Space')
  await page.getByRole('button', { name: 'Expand api', exact: true }).click()
  await expect(node(page, 'Projects')).toHaveAccessibleName(/status Not met/)
  await expect(node(page, 'code-maps')).toHaveAccessibleName(/status Met/)
  await expect(node(page, 'auth')).toHaveAccessibleName(/status Not covered/)
  // The legend says each state in words.
  const legend = page.getByText('Not covered', { exact: true }).last()
  await expect(legend).toBeVisible()
  await expectNoViolation(page)

  // The list view says the same in text.
  await page.getByRole('radio', { name: 'List' }).click()
  const list = page.locator('[data-slot="code-graph"]')
  await expect(list).toContainText('Not covered')
  await expect(list).toContainText('Not met')
  await expectNoViolation(page)
  expect(api.unhandled).toEqual([])
})

test('choosing a requirement highlights its confirmed nodes and frames them', async ({ page }) => {
  const api = await openLayer(page, LAYER_FLAGS, { links: specLinks(), verdicts: specVerdicts() })
  await page.goto(CODE_TAB)
  await requirementButton(page, OWNER_ONLY.statement).click()

  // Its module is opened in place, its nodes drawn and marked as its own, the groups holding them
  // marked too, the rest left without a status.
  await expect(node(page, 'Create a project')).toHaveAccessibleName(/status In this requirement/)
  await expect(node(page, 'Project')).toHaveAccessibleName(/status In this requirement/)
  await expect(node(page, 'Projects')).toHaveAccessibleName(/status Holds its code/)
  await expect(node(page, 'api')).toHaveAccessibleName(/status Holds its code/)
  await expect(node(page, 'auth')).not.toHaveAccessibleName(/status /)
  // The worst verdict of each node any requirement touches stays, as its badge.
  await expect(node(page, 'Projects')).toHaveAccessibleName(/Not met/)
  expect(api.calls).toContain(
    `GET ${LEVELS}?key=${encodeURIComponent(projectsLevel.node?.key ?? '')}`,
  )
  // The path between its two nodes lights up.
  await expect(page.getByText(/^Path: Create a project → Project$/).last()).toBeVisible()

  // Framed: both nodes are inside the canvas.
  const canvas = await graph(page).boundingBox()
  for (const label of ['Create a project', 'Project']) {
    const box = await node(page, label).boundingBox()
    expect(canvas && box).toBeTruthy()
    if (!canvas || !box) continue
    expect(box.x).toBeGreaterThanOrEqual(canvas.x)
    expect(box.y).toBeGreaterThanOrEqual(canvas.y)
    expect(box.x + box.width).toBeLessThanOrEqual(canvas.x + canvas.width)
    expect(box.y + box.height).toBeLessThanOrEqual(canvas.y + canvas.height)
  }

  // Its verdict, comment, missing item and evidence beside the graph.
  const aside = page.getByRole('complementary', { name: 'Requirements' })
  await expect(aside).toContainText(`Shown on the graph: “${OWNER_ONLY.statement}”`)
  await expect(aside.getByTestId('spec-verdict-value')).toHaveText('Not met')
  await expect(aside).toContainText('The update route skips the ownership check.')
  await expect(aside).toContainText('A check before the update')
  await expect(page).toHaveURL(new RegExp(`requirement=${String(OWNER_ONLY.id)}`))

  // A node's panel lists the requirements that touch it.
  await node(page, 'Projects').focus()
  await page.keyboard.press('Enter')
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('heading', { name: 'Requirements' })).toBeVisible()
  await expect(sheet).toContainText('Linked here')
  await expect(sheet).toContainText(IMPORT_TIMEOUT.statement)
  await expect(sheet).toContainText('Linked to what it holds')
  await expect(sheet).toContainText(OWNER_ONLY.statement)
  await expectNoViolation(page)
})

test('framing keeps the focus usable and CodeGraph’s own state', async ({ page }) => {
  await openLayer(page, LAYER_FLAGS, { links: specLinks(), verdicts: specVerdicts() })
  await page.goto(CODE_TAB)

  // A kind hidden and a node's neighbourhood focused before a requirement is chosen…
  await page.getByRole('button', { name: 'Kinds' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Data store' }).click()
  await page.keyboard.press('Escape')
  await expect(node(page, 'Postgres')).toHaveCount(0)
  await node(page, 'web').focus()
  await page.keyboard.press('Space')
  await page.getByRole('button', { name: 'Show its links only' }).click()
  await expect(page.getByRole('button', { name: 'Show everything' })).toBeVisible()

  // …are kept by the remount that frames it. Chosen from the list, the focus goes to its heading.
  await requirementButton(page, OWNER_ONLY.statement).click()
  await expect(node(page, 'Create a project')).toHaveAccessibleName(/status In this requirement/)
  const heading = page.getByRole('heading', { name: /^Shown on the graph:/ })
  await expect(heading).toBeFocused()
  await expect(page.getByRole('button', { name: '1 kind hidden' })).toBeVisible()
  await expect(node(page, 'Postgres')).toHaveCount(0)
  // The neighbourhood of web is still the one shown (its button says so once web is selected).
  await node(page, 'web').click()
  await expect(page.getByRole('button', { name: 'Show everything' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  // Chosen again, it is shown again (its nodes are in view now: selected, not drawn again), and
  // the focus comes back to its heading.
  const canvasBefore = await graph(page).elementHandle()
  await requirementButton(page, IMPORT_TIMEOUT.statement).focus()
  await requirementButton(page, OWNER_ONLY.statement).click()
  await expect(heading).toBeFocused()
  expect(await canvasBefore.evaluate((element) => element.isConnected)).toBe(true)

  // Chosen from a node's panel, the focus was in the graph: it goes to its first node.
  await node(page, 'Projects').focus()
  await page.keyboard.press('Enter')
  await page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp(IMPORT_TIMEOUT.statement) })
    .click()
  await expect(node(page, 'code-maps')).toBeFocused()
})

test('focus moved elsewhere while levels are read is left there', async ({ page }) => {
  const api = await openLayer(page, LAYER_FLAGS, { links: specLinks(), verdicts: specVerdicts() })
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  api.on('GET', LEVELS, async (url) => {
    await gate
    return levelReply(url)
  })
  await page.goto(CODE_TAB)
  await requirementButton(page, OWNER_ONLY.statement).click()
  // While the projects module's level is being read, the owner goes on to another control.
  const elsewhere = requirementButton(page, WEBHOOK_SECRET.statement)
  await elsewhere.focus()
  release()
  await expect(node(page, 'Create a project')).toHaveAccessibleName(/status In this requirement/)
  await expect(elsewhere).toBeFocused()
})

test('a requirement shown by the address does not move the focus', async ({ page }) => {
  await openLayer(page, LAYER_FLAGS, { links: specLinks(), verdicts: specVerdicts() })
  await page.goto(`${CODE_TAB}&requirement=${String(OWNER_ONLY.id)}`)
  await expect(node(page, 'Create a project')).toHaveAccessibleName(/status In this requirement/)
  await expect(page.getByRole('heading', { name: /^Shown on the graph:/ })).toBeVisible()
  // Given time to move it (the node is drawn), the focus is still where the page left it.
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY')
})

test('evidence opens in the code panel only at the map’s commit', async ({ page }) => {
  const api = await openLayer(page, LAYER_FLAGS, { links: specLinks(), verdicts: specVerdicts() })
  api.on('GET', SOURCE, (url) => ({
    body: {
      codeMapId: MAP_ID,
      path: url.searchParams.get('path'),
      commitSha: null,
      text: 'export function assertOwner() {}\n',
      from: Number(url.searchParams.get('from')),
      to: Number(url.searchParams.get('from')),
      lineCount: 40,
      absence: null,
    },
  }))
  await page.goto(`${CODE_TAB}&requirement=${String(OWNER_ONLY.id)}`)
  await page.getByRole('button', { name: `Show ${EVIDENCE_PATH}:4-18 in the code panel` }).click()
  const sheet = page.getByRole('dialog', { name: 'Evidence of the verdict' })
  await expect(sheet).toContainText('export function assertOwner() {}')
  // The existing route, with its own parameters only: a range around the evidence.
  expect(api.calls).toContain(
    `GET ${SOURCE}?path=${encodeURIComponent(EVIDENCE_PATH)}&from=1&to=200`,
  )
  await page.keyboard.press('Escape')

  // Read at another commit: a GitHub link at that commit, and why there is no code panel.
  await requirementButton(page, IMPORT_TIMEOUT.statement).click()
  const aside = page.getByRole('complementary', { name: 'Requirements' })
  await expect(aside).toContainText('This verdict read commit 0a1b2c3')
  await expect(aside.getByRole('button', { name: /in the code panel/ })).toHaveCount(0)
  await expect(
    aside.getByRole('link', {
      name: 'apps/api/app/jobs/import-github-code-map_job.ts:30-42 on GitHub, at the verdict’s commit',
    }),
  ).toHaveAttribute('href', /0a1b2c3d4e5f60718293a4b5c6d7e8f901234567/)
})

test('a node chosen in the graph is linked to the requirement, once confirmed', async ({
  page,
}) => {
  const state: State = { links: specLinks(), verdicts: specVerdicts() }
  const api = await openLayer(page, LAYER_FLAGS, state)
  const posted: unknown[] = []
  api.on('POST', `/requirements/${String(WEBHOOK_SECRET.id)}/code-links`, (_url, request) => {
    const body = request.postDataJSON() as { codeKey: string }
    posted.push(body)
    const added = {
      ...link(700, WEBHOOK_SECRET.id, body.codeKey, 'confirmed', { origin: 'owner' }),
    }
    state.links = [...state.links, added]
    return { status: 201, body: { link: added } }
  })
  await page.goto(`${CODE_TAB}&requirement=${String(WEBHOOK_SECRET.id)}&pick=true`)
  await expect(page.getByRole('status').filter({ hasText: 'Link a node' })).toContainText(
    WEBHOOK_SECRET.statement,
  )

  // A store cannot be linked: the dialog says so and offers no link.
  await node(page, 'Postgres').focus()
  await page.keyboard.press('Space')
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Postgres cannot be linked')
  await expect(dialog.getByRole('button', { name: 'Link', exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  // Cancelled, the node is unselected: choosing it again asks again.
  await expect(node(page, 'Postgres')).toHaveAttribute('aria-pressed', 'false')
  await node(page, 'Postgres').click()
  await expect(dialog).toContainText('Postgres cannot be linked')
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  // A module can: chosen from the keyboard, confirmed, then posted by its code key.
  await node(page, 'api').focus()
  await page.keyboard.press('+')
  await node(page, 'auth').focus()
  await page.keyboard.press('Space')
  await expect(dialog).toContainText(`Link auth to “${WEBHOOK_SECRET.statement}”`)
  await expectNoViolation(page)
  await dialog.getByRole('button', { name: 'Link', exact: true }).click()

  await expect.poll(() => posted).toEqual([{ codeKey: AUTH_MODULE }])
  await expect(page.getByText('Node linked.')).toBeVisible()
  // The mode ends, and the requirement now lives in the code: linked, not judged yet.
  await expect(page).not.toHaveURL(/pick=true/)
  await expect(requirementButton(page, WEBHOOK_SECRET.statement)).toContainText('Not judged')
  await expect(node(page, 'auth')).toHaveAccessibleName(/status In this requirement/)
})

test('the Design tab opens the Code tab to choose a node for a requirement', async ({ page }) => {
  await page.addInitScript((provider) => {
    window.localStorage.setItem('llm-provider', JSON.stringify(provider))
  }, PROVIDER)
  const api = await openLayer(page, LAYER_FLAGS, { links: specLinks(), verdicts: specVerdicts() })
  api
    .on('GET', `/projects/${String(PROJECT_ID)}/decisions`, { body: paginated([]) })
    .on('GET', `/projects/${String(PROJECT_ID)}/design-review`, {
      body: { findings: [], modelFindings: [] },
    })
    .on('GET', `/projects/${String(PROJECT_ID)}/requirement-reviews/estimate`, { body: estimate })
  await page.goto(`/projects/${String(PROJECT_ID)}?tab=design`)
  await page.getByRole('button', { name: WEBHOOK_SECRET.statement, exact: true }).click()
  const sheet = page.getByRole('dialog', { name: WEBHOOK_SECRET.statement })
  const choose = sheet.getByRole('link', { name: 'Choose in the code graph' })
  await expect(choose).toHaveAttribute(
    'href',
    `/projects/${String(PROJECT_ID)}?tab=code&requirement=${String(WEBHOOK_SECRET.id)}&pick=true`,
  )
  await choose.click()
  await expect(page.getByRole('status').filter({ hasText: 'Link a node' })).toBeVisible()
})
