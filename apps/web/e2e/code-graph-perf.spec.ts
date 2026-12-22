// The Code tab on a large graph, near the API's list limits (e2e/fixtures/large-graph.ts), with the
// CPU slowed down four times (Chrome DevTools Protocol, `Emulation.setCPUThrottlingRate`), as on a
// modest laptop. Three times are measured in the page and held to a budget:
//   - first layout shown: from the navigation's start to the system level drawn;
//   - opening an application: from Expand to the layout that draws its 98 modules committed;
//   - opening a module: from its selection (which reads its level, 300 entities and 200
//     processes) to the layout that draws them inside it committed, the Expand click included.
// A large graph draws only what is in view, so "drawn" is the end of CodeGraph's `aria-busy`.
// Budgets: about 1.5 times the slowest of five local runs (production build, Chromium of
// Playwright 1.63, CPU 4x, on an 8-core desktop: first layout 1,789–1,844 ms, opening the
// application 999–1,037 ms, opening the module 2,586–2,690 ms). A slower machine (a CI runner)
// sets its own through the `E2E_BUDGET_*` variables rather than raising these. The second test
// runs the same with the specification layer on (100 requirements of 20 links each, every node
// coloured), held to the same budgets: measured once on that machine with the layer, first layout
// 1,982 ms, opening the application 1,262 ms, opening the module 3,021 ms (without it, in the same
// run: 2,070, 1,056 and 2,961 ms). That test also measures choosing a requirement once the large
// module is open (`chooseRequirement`: its levels read, then opened with the remount that frames
// it, so laid out once): 3,825 to 3,949 ms in five runs (it was 3,997 to 6,573 ms when the groups
// were opened before the remount, laid out twice); budget 6,000 ms
// (`E2E_BUDGET_CHOOSE_REQUIREMENT`). Its 20 nodes spread over ten applications are never all in
// view, so it always remounts; a requirement whose nodes are is only selected (e2e/spec-layer).
// The remount is the cost of framing without a CodeGraph prop for it, which a `frame` prop in
// coreloom-ui would remove.
import { expect, type Page, test } from '@playwright/test'

import { MAP_ID, PROJECT_ID } from './fixtures/code-graph'
import {
  BIG_APP,
  BIG_APP_LABEL,
  BIG_MODULE,
  BIG_MODULE_LABEL,
  bigModuleLevel,
  largeOverview,
} from './fixtures/large-graph'
import { openWorkspace } from './support/workspace'

const CPU_THROTTLE = 4
/** Budgets in milliseconds, at `CPU_THROTTLE`. */
const BUDGET_MS = {
  firstLayout: Number(process.env.E2E_BUDGET_FIRST_LAYOUT ?? 2800),
  openApplication: Number(process.env.E2E_BUDGET_OPEN_APPLICATION ?? 1600),
  openModule: Number(process.env.E2E_BUDGET_OPEN_MODULE ?? 4000),
  chooseRequirement: Number(process.env.E2E_BUDGET_CHOOSE_REQUIREMENT ?? 6000),
} as const

const now = (page: Page) => page.evaluate(() => performance.now())

function graphNode(page: Page, key: string) {
  return page.locator(`[data-code-graph-node="${key}"]`)
}

/**
 * Resolves with the page's clock when the graph's next layout is committed: CodeGraph marks its
 * box `aria-busy` while a layout runs and clears it in the render that draws the new one (a large
 * graph draws only what is in view, so waiting for a node would not say when it is laid out).
 * Armed before the action, awaited after it, then one frame for the paint.
 */
async function armLayoutDone(page: Page) {
  // Armed only once the graph is at rest, so the next layout is the action's.
  await page.locator('[data-slot="code-graph"]:not([aria-busy])').waitFor({ state: 'attached' })
  await page.evaluate(() => {
    const box = document.querySelector('[data-slot="code-graph"]')
    const win = window as unknown as { layoutDone?: Promise<number> }
    win.layoutDone = new Promise<number>((resolve) => {
      if (!box) return
      let busy = false
      const observer = new MutationObserver(() => {
        if (box.hasAttribute('aria-busy')) busy = true
        else if (busy) {
          observer.disconnect()
          requestAnimationFrame(() => {
            resolve(performance.now())
          })
        }
      })
      observer.observe(box, { attributes: true, attributeFilter: ['aria-busy'] })
    })
  })
  return () =>
    page.evaluate(() => (window as unknown as { layoutDone?: Promise<number> }).layoutDone ?? 0)
}

test(
  'a graph at the list limits lays out and opens within its budgets, CPU slowed down 4×',
  // `@perf`: left out of `test:e2e` (and so of CI); run by its path.
  { tag: '@perf' },
  async ({ page }) => {
    test.slow()
    await measure(page, false)
  },
)

test(
  'with the specification layer (100 requirements of 20 links), within the same budgets',
  { tag: '@perf' },
  async ({ page }) => {
    test.slow()
    await measure(page, true)
  },
)

/**
 * 100 requirements of 20 confirmed links each, half on modules of the overview and half on files
 * in their folders, with verdicts of every value: the layer colours every node of the graph.
 */
function layerFixtures() {
  const modules = largeOverview.nodes.filter((n) => n.kind === 'domain')
  const values = ['met', 'partial', 'not_met', 'undecidable'] as const
  const at = '2026-12-15T09:00:00.000Z'
  const requirements = Array.from({ length: 100 }, (_, r) => ({
    id: r + 1,
    projectId: PROJECT_ID,
    category: 'functional' as const,
    priority: 'must' as const,
    statement: `Requirement ${String(r + 1)} holds.`,
    measure: null,
    createdAt: at,
    updatedAt: at,
  }))
  const links = requirements.flatMap((requirement, r) =>
    Array.from({ length: 20 }, (_, i) => {
      const target = modules[(r * 37 + i * 101) % modules.length]
      const onFile = i % 2 === 1
      const path = `${target.path ?? 'apps/'}services/file-${String(i)}.ts`
      return {
        id: r * 20 + i + 1,
        requirementId: requirement.id,
        codeKey: onFile ? `${path}#fn` : target.key,
        state: 'confirmed' as const,
        orphaned: false,
        origin: 'model' as const,
        proposedCommit: null,
        provider: null,
        node: { kind: onFile ? 'function' : 'domain', name: 'n', path, line: 1 },
        createdAt: at,
        updatedAt: at,
      }
    }),
  )
  const verdicts = requirements.slice(0, 80).map((requirement, r) => ({
    id: requirement.id,
    requirementId: requirement.id,
    reviewId: 1,
    codeMapId: MAP_ID,
    commit: 'a'.repeat(40),
    verdict: values[r % values.length] ?? 'met',
    comment: '',
    missing: [],
    evidence: [],
    provider: { kind: 'anthropic', model: 'm' },
    resolution: 'open' as const,
    stale: r % 9 === 0,
    createdAt: at,
    updatedAt: at,
  }))
  return { requirements, links, verdicts }
}

async function measure(page: Page, layer: boolean) {
  const api = await openWorkspace(page, {
    flags: layer ? ['code-graph', 'requirement-verdicts', 'design-records'] : ['code-graph'],
  })
  if (layer) {
    const fixtures = layerFixtures()
    api
      .on('GET', `/projects/${String(PROJECT_ID)}/requirements`, {
        body: {
          data: fixtures.requirements,
          meta: { page: 1, perPage: 100, total: 100, lastPage: 1 },
        },
      })
      .on('GET', `/projects/${String(PROJECT_ID)}/requirement-code-links`, {
        body: { codeMapId: MAP_ID, links: fixtures.links },
      })
      .on('GET', `/projects/${String(PROJECT_ID)}/requirement-verdicts`, {
        body: { verdicts: fixtures.verdicts },
      })
  }
  api
    .on('GET', `/code-maps/${String(MAP_ID)}/graph`, { body: largeOverview })
    .on('GET', `/code-maps/${String(MAP_ID)}/graph/texts`, {
      body: {
        codeMapId: MAP_ID,
        texts: [],
        missing: {
          modules: largeOverview.nodes.filter((n) => n.kind === 'domain').map((n) => n.key),
          processes: [],
        },
      },
    })
    .on('GET', `/code-maps/${String(MAP_ID)}/graph/nodes`, (url) => {
      const key = url.searchParams.get('key')
      if (key === BIG_MODULE) return { body: bigModuleLevel }
      return {
        body: {
          codeMapId: MAP_ID,
          node: largeOverview.nodes.find((n) => n.key === key) ?? null,
          children: largeOverview.nodes.filter((n) => n.parent === key),
          processes: [],
          edges: [],
          truncated: false,
        },
      }
    })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE })

  await page.goto(`/projects/${String(PROJECT_ID)}?tab=code`)
  await graphNode(page, BIG_APP).waitFor()
  const firstLayout = await now(page)

  await graphNode(page, BIG_APP).focus()
  await page.keyboard.press('Space')
  const expandApp = page.getByRole('button', { name: `Expand ${BIG_APP_LABEL}`, exact: true })
  await expandApp.waitFor()
  const appStart = await now(page)
  const appDrawn = await armLayoutDone(page)
  await expandApp.click()
  const openApplication = (await appDrawn()) - appStart

  const moduleStart = await now(page)
  await graphNode(page, BIG_MODULE).focus()
  await page.keyboard.press('Space')
  const expandModule = page.getByRole('button', {
    name: `Expand ${BIG_MODULE_LABEL}`,
    exact: true,
  })
  // The button shows once the module's level is read and drawn as a closed group.
  await expandModule.waitFor()
  const moduleDrawn = await armLayoutDone(page)
  await expandModule.click()
  const openModule = (await moduleDrawn()) - moduleStart
  // The level was drawn inside the module (in the graph's state, whether in view or not).
  await expect(
    page.getByRole('button', { name: `Collapse ${BIG_MODULE_LABEL}`, exact: true }),
  ).toBeVisible()

  const measured = {
    firstLayout: Math.round(firstLayout),
    openApplication: Math.round(openApplication),
    openModule: Math.round(openModule),
    ...(layer ? { chooseRequirement: Math.round(await chooseRequirement(page)) } : {}),
  }
  test
    .info()
    .annotations.push({ type: 'timings (ms, CPU 4x)', description: JSON.stringify(measured) })
  console.log(
    `code graph timings at CPU ${String(CPU_THROTTLE)}x${layer ? ' with the layer' : ''}: ${JSON.stringify(measured)}`,
  )

  expect(measured.firstLayout).toBeLessThan(BUDGET_MS.firstLayout)
  expect(measured.openApplication).toBeLessThan(BUDGET_MS.openApplication)
  expect(measured.openModule).toBeLessThan(BUDGET_MS.openModule)
  if (measured.chooseRequirement !== undefined)
    expect(measured.chooseRequirement).toBeLessThan(BUDGET_MS.chooseRequirement)
}

/**
 * From a click on a requirement (the graph as opened above, its large module included) to the
 * graph drawn again and framed: the levels it needs read, CodeGraph remounted and laid out, its
 * nodes marked. The remount replaces CodeGraph's element, so this waits for the new one at rest
 * with a node of the requirement, rather than for a change of `aria-busy` on the old one.
 */
async function chooseRequirement(page: Page): Promise<number> {
  const start = await now(page)
  await page
    .getByRole('list', { name: 'Requirements of the project' })
    .getByRole('button', { name: /^Requirement 1 holds\./ })
    .click()
  await page.waitForFunction(
    () =>
      document.querySelector('[data-slot="code-graph"]:not([aria-busy])') !== null &&
      document.querySelector('[data-code-graph-node][aria-label*="In this requirement"]') !== null,
    undefined,
    { polling: 'raf', timeout: 60_000 },
  )
  return (await now(page)) - start
}
