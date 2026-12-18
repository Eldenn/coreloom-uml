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
// sets its own through the `E2E_BUDGET_*` variables rather than raising these.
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
    const api = await openWorkspace(page, { flags: ['code-graph'] })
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
    }
    test
      .info()
      .annotations.push({ type: 'timings (ms, CPU 4x)', description: JSON.stringify(measured) })
    console.log(`code graph timings at CPU ${String(CPU_THROTTLE)}x: ${JSON.stringify(measured)}`)

    expect(measured.firstLayout).toBeLessThan(BUDGET_MS.firstLayout)
    expect(measured.openApplication).toBeLessThan(BUDGET_MS.openApplication)
    expect(measured.openModule).toBeLessThan(BUDGET_MS.openModule)
  },
)
