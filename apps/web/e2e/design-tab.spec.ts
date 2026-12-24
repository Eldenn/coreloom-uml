// The Design tab's frame (behind `design-records`) and its Requirements and Decisions views: the
// view, the filters and the open item kept in the address; 500 requirements drawn a few at a time
// on the page's own scroll; the side sheet, and where focus goes when it closes or a row leaves;
// the decisions coding agents proposed; and no serious accessibility violation.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Locator, type Page, test } from '@playwright/test'

import type { Decision, DesignReview, Requirement } from '../src/lib/design-records'
import type { RequirementVerdict } from '../src/lib/requirement-verdicts'
import { architecture, ARCHITECTURE_ID, PROJECT_ID } from './fixtures/code-graph'
import { ruleModules } from './fixtures/code-rules'
import { decision, manyRequirements, viewFinding } from './fixtures/design'
import { estimate, link, ownerCheck, PROVIDER, verdict } from './fixtures/requirement-verdicts'
import type { MockApi } from './support/mock-api'
import { openWorkspace } from './support/workspace'

const PROJECT = `/projects/${String(PROJECT_ID)}`
const DESIGN_TAB = `${PROJECT}?tab=design`
const ALL_FLAGS = ['requirement-verdicts', 'code-graph']

const paginated = <T>(rows: readonly T[], url?: URL) => {
  const perPage = Math.min(100, Number(url?.searchParams.get('perPage') ?? 100))
  const page = Number(url?.searchParams.get('page') ?? 1)
  return {
    data: rows.slice((page - 1) * perPage, page * perPage),
    meta: {
      page,
      perPage,
      total: rows.length,
      lastPage: Math.max(1, Math.ceil(rows.length / perPage)),
    },
  }
}

/** What the mocked API holds, changed by the screen's writes. */
interface Held {
  requirements: Requirement[]
  decisions: Decision[]
  verdicts: RequirementVerdict[]
  review: DesignReview
}

const NO_FINDING: DesignReview = { findings: [], modelFindings: [] }

async function openDesign(
  page: Page,
  held: Partial<Held> = {},
  flags: readonly string[] = ALL_FLAGS,
): Promise<{ api: MockApi; stored: Held }> {
  await page.addInitScript((provider) => {
    window.localStorage.setItem('llm-provider', JSON.stringify(provider))
  }, PROVIDER)
  const api = await openWorkspace(page, { flags: ['design-records', ...flags] })
  const stored: Held = {
    requirements: [],
    decisions: [],
    verdicts: [],
    review: NO_FINDING,
    ...held,
  }
  api
    .on('GET', `${PROJECT}/requirements`, (url) => ({ body: paginated(stored.requirements, url) }))
    .on('GET', `${PROJECT}/decisions`, (url) => ({ body: paginated(stored.decisions, url) }))
    .on('GET', `${PROJECT}/design-review`, () => ({ body: stored.review }))
    .on('GET', `${PROJECT}/requirement-code-links`, () => ({
      body: {
        codeMapId: 41,
        links: stored.requirements
          .slice(0, 1)
          .map((item) => link(1, item.id, ownerCheck, 'confirmed')),
      },
    }))
    .on('GET', `${PROJECT}/requirement-verdicts`, () => ({ body: { verdicts: stored.verdicts } }))
    .on('GET', '/account/deprecated-calls', { body: { calls: [] } })
    .on('GET', `${PROJECT}/requirement-reviews/estimate`, { body: estimate })
    .on('GET', `${PROJECT}/requirement-reviews/rule-modules`, { body: ruleModules })
    .on('GET', `${PROJECT}/ai-runs`, { body: { data: [] } })
    .on('GET', `${PROJECT}/code-rule-proposals`, { body: { data: [] } })
    .on('PATCH', /^\/requirement-verdicts\/\d+$/, (url, request) => {
      const id = Number(url.pathname.split('/').at(-1))
      const change = request.postDataJSON() as Pick<RequirementVerdict, 'resolution'>
      stored.verdicts = stored.verdicts.map((item) =>
        item.id === id ? { ...item, ...change } : item,
      )
      return { body: { verdict: stored.verdicts.find((item) => item.id === id) } }
    })
    .on('PATCH', /^\/design-findings\/\d+$/, (url, request) => {
      const id = Number(url.pathname.split('/').at(-1))
      const change = request.postDataJSON() as Pick<RequirementVerdict, 'resolution'>
      const modelFindings = stored.review.modelFindings.map((item) =>
        item.id === id ? { ...item, ...change } : item,
      )
      stored.review = { ...stored.review, modelFindings }
      return { body: { finding: modelFindings.find((item) => item.id === id) } }
    })
    .on('DELETE', /^\/requirements\/\d+$/, (url) => {
      const id = Number(url.pathname.split('/').at(-1))
      stored.requirements = stored.requirements.filter((item) => item.id !== id)
      return { status: 204, body: null }
    })
    .on('DELETE', /^\/decisions\/\d+$/, (url) => {
      const id = Number(url.pathname.split('/').at(-1))
      stored.decisions = stored.decisions.filter((item) => item.id !== id)
      return { status: 204, body: null }
    })
    .on('PATCH', /^\/decisions\/\d+$/, (url) => {
      const id = Number(url.pathname.split('/').at(-1))
      stored.decisions = stored.decisions.map((item) =>
        item.id === id ? { ...item, origin: 'owner' as const } : item,
      )
      return { body: { decision: stored.decisions.find((item) => item.id === id) } }
    })
  return { api, stored }
}

const views = (page: Page) => page.getByRole('navigation', { name: 'Views of the design' })
const list = (page: Page, name: string) => page.getByRole('list', { name, exact: true })
const row = (page: Page, statement: string) =>
  page.getByRole('button', { name: statement, exact: true })

/** An answer the test holds back until it calls `release`. */
function hold() {
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  return { held, release }
}

async function expectNoSeriousViolation(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(
    axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical'),
  ).toEqual([])
}

/** How many rows a list holds, drawn or not. */
async function expectRows(page: Page, name: string, count: number) {
  await expect(list(page, name).getByRole('listitem').first()).toHaveAttribute(
    'aria-setsize',
    String(count),
  )
}

async function choose(page: Page, filter: string, option: string) {
  await page.getByRole('combobox', { name: filter }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

/** Whether nothing covers the row's text: neither the header nor the filters. */
async function expectNotCovered(target: Locator) {
  await expect(target).toBeInViewport()
  expect(
    await target.evaluate((element) => {
      const box = element.getBoundingClientRect()
      const top = document.elementFromPoint(box.left + 4, box.top + 4)
      return top !== null && (element.contains(top) || top.contains(element))
    }),
  ).toBe(true)
}

test.beforeEach(({ page }) => {
  page.on('console', (message) => {
    // The browser's own line on a failed request: some tests answer 500 on purpose.
    if (message.text().startsWith('Failed to load resource')) return
    expect(['error', 'warning'], message.text()).not.toContain(message.type())
  })
})

test('the tab opens Requirements; each view has its address, Back returns, a reload keeps all', async ({
  page,
}) => {
  const requirements = manyRequirements(12)
  const { api } = await openDesign(page, {
    requirements,
    decisions: [decision(201, 'Which shape?')],
  })
  await page.goto(DESIGN_TAB)
  await expect(views(page).getByRole('link', { name: /^Requirements/ })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(views(page).getByRole('link', { name: 'Requirements 12' })).toBeVisible()
  await expect(list(page, 'Requirements').getByRole('listitem')).toHaveCount(12)

  await page.getByRole('searchbox', { name: 'Search the requirements' }).fill('owner')
  await expect(page).toHaveURL(/q=owner/)
  for (const [name, view] of [
    ['Decisions 1', 'decisions'],
    ['Rules to sort 0', 'rules'],
    ['Review 0', 'review'],
  ] as const) {
    await views(page).getByRole('link', { name }).click()
    await expect(page).toHaveURL(new RegExp(`list=${view}`))
    await expect(views(page).getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
    // Another view starts with no filter.
    await expect(page).not.toHaveURL(/q=owner/)
  }
  await page.goBack()
  await expect(page).toHaveURL(/list=rules/)
  await page.goBack()
  await page.goBack()
  // The first view, as it was left.
  await expect(page.getByRole('searchbox', { name: 'Search the requirements' })).toHaveValue(
    'owner',
  )
  await expect(list(page, 'Requirements').getByRole('listitem')).toHaveCount(3)

  await choose(page, 'Priority', 'Should')
  await expect(list(page, 'Requirements').getByRole('listitem')).toHaveCount(2)
  const statement = requirements[5]?.statement ?? ''
  await row(page, statement).click()
  await expect(page.getByRole('dialog', { name: statement })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('dialog', { name: statement })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('searchbox', { name: 'Search the requirements' })).toHaveValue(
    'owner',
  )
  await expect(page.getByRole('combobox', { name: 'Priority: Should' })).toBeVisible()
  await expect(list(page, 'Requirements').getByRole('listitem')).toHaveCount(2)
  expect(api.unhandled).toEqual([])
})

test('500 requirements: a few rows are drawn, on the page’s own scroll', async ({ page }) => {
  const requirements = manyRequirements(500)
  const { api } = await openDesign(page, { requirements })
  await page.goto(DESIGN_TAB)
  const rows = list(page, 'Requirements').getByRole('listitem')
  await expect(row(page, requirements[0]?.statement ?? '')).toBeVisible()
  await expect(views(page).getByRole('link', { name: 'Requirements 500' })).toBeVisible()
  expect(await rows.count()).toBeLessThan(80)
  await expect(rows.first()).toHaveAttribute('aria-setsize', '500')
  // Read whole: the first page, then the four others.
  expect(api.calls.filter((call) => call.includes('/requirements?'))).toHaveLength(5)

  await page.keyboard.press('End')
  const last = row(page, requirements[499]?.statement ?? '')
  await expect(last).toBeInViewport()
  expect(await rows.count()).toBeLessThan(80)
  // The filters stay under the header, and nothing in the page scrolls but the page.
  await expect(page.getByRole('searchbox', { name: 'Search the requirements' })).toBeInViewport()
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll('main, main *')]
        .filter(
          (element) =>
            /auto|scroll/.test(getComputedStyle(element).overflowY) &&
            element.scrollHeight > element.clientHeight + 1,
        )
        .map((element) => element.className),
    ),
  ).toEqual([])

  // A filter typed from the bottom shows its results from the first.
  await page.getByRole('searchbox', { name: 'Search the requirements' }).fill('owner')
  await expectNotCovered(row(page, requirements[0]?.statement ?? ''))
})

test('Tab and Shift+Tab go from row to row, and focus never falls on the page', async ({
  page,
}) => {
  const requirements = manyRequirements(500)
  await openDesign(page, { requirements })
  await page.goto(DESIGN_TAB)
  await row(page, requirements[0]?.statement ?? '').focus()
  for (let step = 1; step <= 40; step++) {
    await page.keyboard.press('Tab')
    await expect(row(page, requirements[step]?.statement ?? '')).toBeFocused()
  }
  for (let step = 39; step >= 15; step--) {
    await page.keyboard.press('Shift+Tab')
    const target = row(page, requirements[step]?.statement ?? '')
    await expect(target).toBeFocused()
    await expectNotCovered(target)
  }
  // Scrolled far away with the wheel, the focused row stays: Tab goes on from it.
  await page.mouse.move(600, 500)
  await page.mouse.wheel(0, 12_000)
  await expect(row(page, requirements[15]?.statement ?? '')).not.toBeInViewport()
  await expect(row(page, requirements[15]?.statement ?? '')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(row(page, requirements[16]?.statement ?? '')).toBeFocused()
})

test('search and filters narrow the list; no result says so and clears', async ({ page }) => {
  const requirements = manyRequirements(30)
  const { api } = await openDesign(page, {
    requirements,
    verdicts: [
      verdict(1, 1001, 'not_met'),
      verdict(2, 1002, 'met', { stale: true }),
      verdict(3, 1003, 'met'),
    ],
  })
  await page.goto(DESIGN_TAB)
  const rows = list(page, 'Requirements').getByRole('listitem')
  await expectRows(page, 'Requirements', 30)
  // The verdict is on the row, in words.
  await expect(rows.nth(0)).toContainText('Not met')
  await expect(rows.nth(1)).toContainText('Stale')

  await choose(page, 'Verdict', 'Not judged')
  await expectRows(page, 'Requirements', 27)
  await choose(page, 'Verdict', 'Stale verdict')
  await expectRows(page, 'Requirements', 1)
  await expect(page.getByText('1 of 30')).toBeVisible()
  await page.getByRole('button', { name: 'Clear the “Verdict” filter' }).click()
  await expectRows(page, 'Requirements', 30)
  await choose(page, 'Category', 'Security')
  await expectRows(page, 'Requirements', 4)
  await choose(page, 'Priority', 'Must')
  await expectRows(page, 'Requirements', 1)

  const search = page.getByRole('searchbox', { name: 'Search the requirements' })
  await search.pressSequentially('nothing says this')
  await expect(search).toHaveValue('nothing says this')
  await expect(page.getByText('Nothing matches these filters')).toBeVisible()
  await expectNoSeriousViolation(page)
  await page.getByRole('button', { name: 'Clear the filters' }).click()
  await expectRows(page, 'Requirements', 30)
  await expect(search).toHaveValue('')
  await expect(page).not.toHaveURL(/q=|category=|priority=/)
  await expect(page.getByRole('heading', { name: 'Requirements', exact: true })).toBeFocused()
  expect(api.unhandled).toEqual([])
})

test('a view says when it loads, when it failed, with a retry, and when it is empty', async ({
  page,
}) => {
  const { api } = await openDesign(page)
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  api.on('GET', `${PROJECT}/requirements`, async () => {
    await held
    return { status: 422, body: { error: { message: 'Refused' } } }
  })
  await page.goto(DESIGN_TAB)
  await expect(page.getByRole('status', { name: 'Loading' })).toBeVisible()
  release()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('could not be loaded')
  // The other views are not held back.
  await expect(views(page).getByRole('link', { name: 'Decisions 0' })).toBeVisible()
  api.on('GET', `${PROJECT}/requirements`, { body: paginated([]) })
  await alert.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByText('No requirement yet')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add a requirement' })).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('a row opens its sheet, which closes back onto it', async ({ page }) => {
  const requirements = manyRequirements(200)
  const first = { ...manyRequirements(1)[0], measure: 'No write by another account' } as Requirement
  const { api } = await openDesign(page, {
    requirements: [first, ...requirements.slice(1)],
    verdicts: [verdict(1, first.id, 'not_met', { comment: 'No check before the write.' })],
  })
  await page.goto(DESIGN_TAB)
  await row(page, first.statement).focus()
  await page.keyboard.press('Enter')
  const sheet = page.getByRole('dialog', { name: first.statement })
  await expect(sheet).toContainText('No write by another account')
  await expect(sheet.getByText('assertOwner')).toBeVisible()
  await expect(sheet.getByText('No check before the write.')).toBeVisible()
  await expect(sheet.getByRole('link', { name: /assert-owner\.ts:4-18/ })).toBeVisible()
  await expect(sheet.getByRole('button', { name: /^Delete/ })).toBeVisible()
  await expectNoSeriousViolation(page)

  await sheet.getByRole('button', { name: /^Edit/ }).click()
  const form = page.getByRole('dialog', { name: 'Edit the requirement' })
  await expect(form.getByLabel('Measure')).toHaveValue('No write by another account')
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(row(page, first.statement)).toBeFocused()

  // Opened by its address, far down the list: closing lands on its row, drawn for it.
  const far = requirements[180]
  await page.goto(`${DESIGN_TAB}&item=${String(far.id)}`)
  await expect(page.getByRole('dialog', { name: far.statement })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(row(page, far.statement)).toBeFocused()
  await expectNotCovered(row(page, far.statement))

  // An item that is not there, or no longer: the list, no sheet, no error.
  await page.goto(`${DESIGN_TAB}&item=999999`)
  await expect(row(page, first.statement)).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(api.unhandled).toEqual([])
})

test('after a deletion focus is on the row now at that place, or on the title', async ({
  page,
}) => {
  const requirements = manyRequirements(3)
  const { api } = await openDesign(page, { requirements })
  await page.goto(DESIGN_TAB)
  const remove = async (statement: string) => {
    await row(page, statement).click()
    const sheet = page.getByRole('dialog', { name: statement })
    await sheet.getByRole('button', { name: /^Delete/ }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    await expect(sheet).toHaveCount(0)
    await expect(row(page, statement)).toHaveCount(0)
  }
  const [one = '', two = '', three = ''] = requirements.map((item) => item.statement)
  await remove(two)
  await expect(row(page, three)).toBeFocused()
  await remove(three)
  await expect(row(page, one)).toBeFocused()
  await remove(one)
  await expect(page.getByRole('heading', { name: 'Requirements', exact: true })).toBeFocused()
  expect(api.unhandled).toEqual([])
})

test('decisions: what coding agents proposed comes first, kept or dismissed on its row', async ({
  page,
}) => {
  const old = decision(201, 'How are mails sent?')
  const { api } = await openDesign(page, {
    requirements: manyRequirements(2),
    decisions: [
      decision(301, 'Which queue?', { status: 'superseded' }),
      old,
      decision(204, 'Mails through a queue?', {
        origin: 'agent',
        status: 'proposed',
        supersedesId: old.id,
      }),
      decision(203, 'A cache for the graph?', {
        origin: 'agent',
        status: 'proposed',
        chosen: null,
      }),
    ],
  })
  await page.goto(`${DESIGN_TAB}&list=decisions`)
  const rows = list(page, 'Decisions').getByRole('listitem')
  await expect(rows).toHaveCount(4)
  await expect(rows.nth(0)).toContainText('Mails through a queue?')
  await expect(rows.nth(0)).toContainText('Coding agent')
  await expect(rows.nth(0)).toContainText('Would replace: How are mails sent?')
  await expect(rows.nth(1)).toContainText('A cache for the graph?')
  await expect(rows.nth(2)).toContainText('Superseded')
  await expect(rows.nth(2).getByRole('button', { name: /^Keep/ })).toHaveCount(0)
  await expectNoSeriousViolation(page)

  // The sheet holds the whole record.
  await row(page, 'Mails through a queue?').click()
  const sheet = page.getByRole('dialog', { name: 'Mails through a queue?' })
  await expect(sheet.getByText('A network between modules.')).toBeVisible()
  await expect(sheet.getByText('One database to operate.')).toBeVisible()
  await expect(sheet.getByRole('button', { name: /^Edit/ })).toHaveCount(0)
  await expectNoSeriousViolation(page)
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Keep “Mails through a queue?”' }).click()
  await expect(page.getByText('Kept: it is now one of your decisions.')).toBeVisible()
  await expect(rows.nth(0)).toContainText('A cache for the graph?')
  await expect(row(page, 'A cache for the graph?')).toBeFocused()

  await page.getByRole('button', { name: 'Dismiss “A cache for the graph?”' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Dismiss' }).click()
  await expect(rows).toHaveCount(3)
  await expect(row(page, 'Which queue?')).toBeFocused()

  await page.getByRole('searchbox', { name: 'Search the decisions' }).fill('MAILS')
  await expect(rows).toHaveCount(2)
  await choose(page, 'Status', 'Accepted')
  await expect(rows).toHaveCount(1)
  await row(page, 'How are mails sent?').click()
  const kept = page.getByRole('dialog', { name: 'How are mails sent?' })
  await expect(kept.getByRole('button', { name: /^Edit/ })).toBeVisible()
  await expect(kept.getByRole('button', { name: /^Delete/ })).toBeVisible()

  // Where the Model tab's links about a decision lead.
  await page.goto(`${DESIGN_TAB}&list=decisions&item=${String(old.id)}`)
  await expect(kept).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('the decision form finds one requirement among 500 by typing', async ({ page }) => {
  const requirements = manyRequirements(500)
  const { api } = await openDesign(page, { requirements })
  await page.goto(`${DESIGN_TAB}&list=decisions`)
  await page.getByRole('button', { name: 'Add a decision' }).click()
  const form = page.getByRole('dialog', { name: 'New decision' })
  await form.getByRole('combobox', { name: 'Requirements it serves' }).click()
  await page.getByPlaceholder('Search').last().fill('(437)')
  const options = page.getByRole('option')
  // The search is a loose one: the best match comes first.
  await expect(options.first()).toHaveText(requirements[436]?.statement ?? '')
  await options.first().click()
  await page.keyboard.press('Escape')
  await expect(form.getByRole('combobox', { name: 'Requirements it serves' })).toContainText(
    requirements[436]?.statement ?? '',
  )
  expect(api.unhandled).toEqual([])
})

test('with code-graph off there is no Rules view, and its address shows Requirements', async ({
  page,
}) => {
  const { api } = await openDesign(page, { requirements: manyRequirements(2) }, [
    'requirement-verdicts',
  ])
  await page.goto(`${DESIGN_TAB}&list=rules`)
  await expect(list(page, 'Requirements').getByRole('listitem')).toHaveCount(2)
  await expect(views(page).getByRole('link')).toHaveCount(3)
  await expect(views(page).getByRole('link', { name: /^Requirements/ })).toHaveAttribute(
    'aria-current',
    'page',
  )
  expect(api.unhandled).toEqual([])
})

test('dismissed from its sheet, a decision leaves the focus on the row now at its place', async ({
  page,
}) => {
  const proposed = { origin: 'agent', status: 'proposed' } as const
  const { api } = await openDesign(page, {
    decisions: [
      decision(204, 'Mails through a queue?', proposed),
      decision(203, 'A cache for the graph?', proposed),
      decision(201, 'How are mails sent?'),
    ],
  })
  await page.goto(`${DESIGN_TAB}&list=decisions`)
  await row(page, 'A cache for the graph?').click()
  const sheet = page.getByRole('dialog', { name: 'A cache for the graph?' })
  await sheet.getByRole('button', { name: /^Dismiss/ }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Dismiss' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(row(page, 'How are mails sent?')).toBeFocused()
  expect(api.unhandled).toEqual([])
})

for (const [view, statements] of [
  ['requirements', manyRequirements(3).map((item) => item.statement)],
  ['decisions', ['Which shape?', 'Which queue?', 'Which cache?']],
] as const) {
  test(`${view}: a deletion that ends late leaves the next sheet, and the focus, alone`, async ({
    page,
  }) => {
    const { api, stored } = await openDesign(page, {
      requirements: manyRequirements(3),
      decisions: ['Which shape?', 'Which queue?', 'Which cache?'].map((title, index) =>
        decision(1001 + index, title),
      ),
    })
    const [one, two, three] = statements
    let answer = hold()
    api.on('DELETE', new RegExp(`^/${view}/\\d+$`), async (url) => {
      await answer.held
      const id = Number(url.pathname.split('/').at(-1))
      stored.requirements = stored.requirements.filter((item) => item.id !== id)
      stored.decisions = stored.decisions.filter((item) => item.id !== id)
      return { status: 204, body: null }
    })
    await page.goto(`${DESIGN_TAB}&list=${view}`)
    /** Asks for the deletion, then closes the sheet without waiting for it. */
    const removeAndLeave = async (statement: string) => {
      await row(page, statement).click()
      const sheet = page.getByRole('dialog', { name: statement })
      await sheet.getByRole('button', { name: /^Delete/ }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
      await sheet.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(sheet).toHaveCount(0)
    }

    await removeAndLeave(one)
    await row(page, two).click()
    const next = page.getByRole('dialog', { name: two })
    await expect(next).toBeFocused()
    answer.release()
    await expect(page.getByText(/deleted\.$/)).toBeVisible()
    await expect(next).toBeFocused()
    await expect(page).toHaveURL(/item=1002/)
    await page.keyboard.press('Escape')
    await expect(row(page, one)).toHaveCount(0)
    await expect(row(page, two)).toBeFocused()

    // Nothing else opened: the row that had the focus is gone, the one now at its place takes it.
    answer = hold()
    await removeAndLeave(two)
    await expect(row(page, two)).toBeFocused()
    answer.release()
    await expect(row(page, two)).toHaveCount(0)
    await expect(row(page, three)).toBeFocused()
    expect(api.unhandled).toEqual([])
  })
}

test('closing a sheet leaves no step behind: Back does not open it again', async ({ page }) => {
  const requirements = manyRequirements(2)
  await openDesign(page, { requirements })
  await page.goto(`${DESIGN_TAB}&list=decisions`)
  await views(page)
    .getByRole('link', { name: /^Requirements/ })
    .click()
  await row(page, requirements[0].statement).click()
  const sheet = page.getByRole('dialog', { name: requirements[0].statement })
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await page.goBack()
  await expect(sheet).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(/list=decisions/)
  // Opened, it is a step of its own: Back closes it.
  await views(page)
    .getByRole('link', { name: /^Requirements/ })
    .click()
  await row(page, requirements[0].statement).click()
  await expect(sheet).toBeVisible()
  await page.goBack()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/list=requirements/)
})

test('a requirement deleted or edited changes its verdict in Review without a reload', async ({
  page,
}) => {
  const requirements = manyRequirements(3)
  const [first, second] = requirements
  const { api, stored } = await openDesign(page, {
    requirements,
    verdicts: [verdict(1, first.id, 'not_met'), verdict(2, second.id, 'met')],
    review: { findings: [], modelFindings: [viewFinding(71, { resolution: 'dismissed' })] },
  })
  api
    .on('DELETE', `/requirements/${String(first.id)}`, () => {
      stored.requirements = stored.requirements.filter((item) => item.id !== first.id)
      stored.verdicts = stored.verdicts.filter((item) => item.requirementId !== first.id)
      return { status: 204, body: null }
    })
    // The API: a verdict on another statement or measure is stale.
    .on('PATCH', `/requirements/${String(second.id)}`, () => {
      stored.verdicts = stored.verdicts.map((item) => ({ ...item, stale: true }))
      return { body: { requirement: second } }
    })
  await page.goto(DESIGN_TAB)
  await expect(views(page).getByRole('link', { name: 'Review 1' })).toBeVisible()
  await row(page, first.statement).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Delete/ })
    .click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(views(page).getByRole('link', { name: 'Review 0' })).toBeVisible()
  await views(page).getByRole('link', { name: 'Review 0' }).click()
  await expect(page.getByText('No verdict to handle.')).toBeVisible()
  // The one finding of the views was dismissed: not the same as none yet.
  await expect(page.getByText('Nothing left to handle.')).toBeVisible()
  await expect(page.getByText('No finding yet.')).toHaveCount(0)

  await views(page)
    .getByRole('link', { name: /^Requirements/ })
    .click()
  await row(page, second.statement).click()
  const sheet = page.getByRole('dialog', { name: second.statement })
  await sheet.getByRole('button', { name: /^Edit/ }).click()
  const form = page.getByRole('dialog', { name: 'Edit the requirement' })
  await form.getByLabel('Measure').fill('Under a second')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toHaveCount(0)
  await expect(sheet.getByText('The code or the requirement changed since.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(views(page).getByRole('link', { name: 'Review 1' })).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('Review: requirements being read, or not read, are never said to be deleted', async ({
  page,
}) => {
  const requirements = manyRequirements(2)
  const { api } = await openDesign(page, {
    requirements,
    verdicts: [verdict(1, requirements[0].id, 'not_met')],
  })
  const { held, release } = hold()
  api.on('GET', `${PROJECT}/requirements`, async () => {
    await held
    return { status: 422, body: { error: { message: 'Refused' } } }
  })
  await page.goto(`${DESIGN_TAB}&list=review`)
  const verdicts = page.getByRole('region', { name: 'Verdicts to handle' })
  const found = page.getByRole('region', { name: 'Found in the views' })
  const wrong = page.getByText(/deleted since|Add a requirement or a decision/)
  await expect(verdicts.getByRole('status', { name: 'Loading' })).toBeVisible()
  await expect(found.getByRole('status', { name: 'Loading' })).toBeVisible()
  await expect(wrong).toHaveCount(0)
  release()
  for (const group of [verdicts, found])
    await expect(group.getByRole('alert')).toContainText('could not be loaded')
  await expect(verdicts.getByText('The requirements could not be loaded.')).toBeVisible()
  await expect(wrong).toHaveCount(0)
  // What needs no requirement is there.
  await expect(page.getByText('Nothing to report.')).toBeVisible()
  await expect(views(page).getByRole('link', { name: 'Review 1' })).toBeVisible()
  await expectNoSeriousViolation(page)

  api.on('GET', `${PROJECT}/requirements`, { body: paginated(requirements) })
  await verdicts.getByRole('button', { name: 'Retry' }).click()
  await expect(row(page, requirements[0].statement)).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(api.unhandled).toEqual([])
})

test('Review: a finding about a decision shows while the requirements cannot be read', async ({
  page,
}) => {
  const { api } = await openDesign(page, {
    decisions: [decision(201, 'Which shape?', { requirementIds: [1001] })],
    review: { findings: [], modelFindings: [viewFinding(71, { decisionId: 201 })] },
  })
  api.on('GET', `${PROJECT}/requirements`, {
    status: 422,
    body: { error: { message: 'Refused' } },
  })
  await page.goto(`${DESIGN_TAB}&list=review`)
  const found = page.getByRole('region', { name: 'Found in the views' })
  await expect(found.getByText('Which shape?')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)

  // The decision's sheet says it could not read those it serves, and shows the rest.
  await page.goto(`${DESIGN_TAB}&list=decisions&item=201`)
  const sheet = page.getByRole('dialog', { name: 'Which shape?' })
  await expect(sheet.getByRole('alert')).toContainText('could not be loaded')
  await expect(sheet.getByText('One database to operate.')).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('Requirements: the verdict filter waits for the verdicts, and says when they fail', async ({
  page,
}) => {
  const { api } = await openDesign(page, { requirements: manyRequirements(3) })
  const { held, release } = hold()
  api.on('GET', `${PROJECT}/requirement-verdicts`, async () => {
    await held
    return { status: 422, body: { error: { message: 'Refused' } } }
  })
  await page.goto(`${DESIGN_TAB}&verdict=unjudged`)
  await expect(page.getByRole('combobox', { name: 'Verdict: Not judged' })).toBeVisible()
  await expect(page.getByRole('status', { name: 'Loading' })).toBeVisible()
  await expect(list(page, 'Requirements')).toHaveCount(0)
  release()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('The verdicts could not be loaded.')
  await expect(list(page, 'Requirements')).toHaveCount(0)
  await expectNoSeriousViolation(page)

  // Without that filter the requirements show, and what is missing on them is said.
  await page.getByRole('button', { name: 'Clear the “Verdict” filter' }).click()
  await expect(list(page, 'Requirements').getByRole('listitem')).toHaveCount(3)
  await expect(alert).toBeVisible()

  api.on('GET', `${PROJECT}/requirement-verdicts`, {
    body: { verdicts: [verdict(1, 1001, 'not_met')] },
  })
  await choose(page, 'Verdict', 'Not met')
  await expect(list(page, 'Requirements')).toHaveCount(0)
  await alert.getByRole('button', { name: 'Retry' }).click()
  await expect(list(page, 'Requirements').getByRole('listitem')).toHaveCount(1)
  await expect(alert).toHaveCount(0)
  expect(api.unhandled).toEqual([])
})

/** The project's architecture, with one view drawn. */
const drawnArchitecture = {
  ...architecture,
  diagrams: architecture.diagrams.slice(0, 1).map((diagram) => ({
    ...diagram,
    content: { kind: 'component' as const, elements: [], relations: [] },
  })),
}
const REFUSED = { status: 422, body: { error: { message: 'Refused' } } }

test('diagrams being read, or not read, are never taken for none', async ({ page }) => {
  const [view] = drawnArchitecture.diagrams
  const { api } = await openDesign(page, {
    requirements: manyRequirements(2),
    decisions: [decision(201, 'Which shape?', { diagramIds: [view.id] })],
    review: { findings: [], modelFindings: [viewFinding(71, { decisionId: 201 })] },
  })
  const detail = `/architectures/${String(ARCHITECTURE_ID)}`
  const { held, release } = hold()
  api
    .on('GET', '/architectures', { body: paginated([drawnArchitecture]) })
    .on('GET', detail, async () => {
      await held
      return REFUSED
    })
  await page.goto(`${DESIGN_TAB}&list=review`)
  const found = page.getByRole('region', { name: 'Found in the views' })
  const wrong = page.getByText(/^Add a requirement or a decision/)
  await expect(found.getByRole('status', { name: 'Loading' })).toBeVisible()
  await expect(wrong).toHaveCount(0)
  release()
  const failed = 'The diagrams could not be loaded.'
  await expect(found.getByRole('alert')).toContainText(failed)
  await expect(wrong).toHaveCount(0)
  // The finding needs them only to say where it is.
  await expect(found.getByText('Which shape?')).toBeVisible()
  await expectNoSeriousViolation(page)

  await page.goto(`${DESIGN_TAB}&list=decisions&item=201`)
  const sheet = page.getByRole('dialog', { name: 'Which shape?' })
  await expect(sheet.getByRole('alert')).toContainText(failed)
  // The list of architectures was read: the retry reads the one that failed.
  api.on('GET', detail, { body: { architecture: drawnArchitecture } })
  await sheet.getByRole('button', { name: 'Retry' }).click()
  await expect(sheet.getByText('Diagrams it shapes')).toBeVisible()
  await expect(sheet.getByRole('alert')).toHaveCount(0)
  await page.goto(`${DESIGN_TAB}&list=review`)
  await expect(page.getByRole('button', { name: 'Review the views' })).toBeEnabled()

  // Read, and nothing is drawn: now it is said.
  api.on('GET', '/architectures', { body: paginated([]) })
  await page.reload()
  await expect(wrong).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('the decision form says what it could not read, and a retry brings its fields', async ({
  page,
}) => {
  const requirements = manyRequirements(2)
  const { api } = await openDesign(page)
  api
    .on('GET', `${PROJECT}/requirements`, REFUSED)
    .on('GET', '/architectures', { body: paginated([drawnArchitecture]) })
    .on('GET', `/architectures/${String(ARCHITECTURE_ID)}`, REFUSED)
  await page.goto(`${DESIGN_TAB}&list=decisions`)
  await page.getByRole('button', { name: 'Add a decision' }).click()
  const form = page.getByRole('dialog', { name: 'New decision' })
  const alerts = form.getByRole('alert')
  await expect(alerts).toHaveText([
    /The requirements could not be loaded\./,
    /The diagrams could not be loaded\./,
  ])
  await expectNoSeriousViolation(page)
  await form.getByLabel('Question').fill('Which queue?')
  api
    .on('GET', `${PROJECT}/requirements`, { body: paginated(requirements) })
    .on('GET', `/architectures/${String(ARCHITECTURE_ID)}`, {
      body: { architecture: drawnArchitecture },
    })
  await alerts.first().getByRole('button', { name: 'Retry' }).click()
  await expect(form.getByRole('combobox', { name: 'Requirements it serves' })).toBeVisible()
  await alerts.first().getByRole('button', { name: 'Retry' }).click()
  await expect(form.getByRole('combobox', { name: 'Diagrams it shapes' })).toBeVisible()
  // Retrying is not saving: nothing is refused, what was typed stays.
  await expect(alerts).toHaveCount(0)
  await expect(form.getByLabel('Question')).toHaveValue('Which queue?')
  expect(api.unhandled).toEqual([])
})

for (const [view, title, field] of [
  ['requirements', 'Edit the requirement', 'Measure'],
  ['decisions', 'Edit the decision', 'Consequences'],
] as const) {
  test(`${view}: a save that ends late leaves the form opened since`, async ({ page }) => {
    const requirements = manyRequirements(2)
    const decisions = [decision(1001, 'Which shape?'), decision(1002, 'Which queue?')]
    const { api } = await openDesign(page, { requirements, decisions })
    const { held, release } = hold()
    api.on('PATCH', `/${view}/1001`, async () => {
      await held
      return { body: { requirement: requirements[0], decision: decisions[0] } }
    })
    const names =
      view === 'requirements'
        ? requirements.map((item) => item.statement)
        : decisions.map((item) => item.title)
    await page.goto(`${DESIGN_TAB}&list=${view}`)
    const form = page.getByRole('dialog', { name: title })
    const edit = async (name: string) => {
      await row(page, name).click()
      await page.getByRole('dialog', { name }).getByRole('button', { name: /^Edit/ }).click()
      await expect(form).toBeVisible()
    }
    await edit(names[0])
    const asked = page.waitForRequest((request) => request.method() === 'PATCH')
    await form.getByRole('button', { name: 'Save' }).click()
    await asked
    await page.keyboard.press('Escape')
    // The sheet it was opened from is in front again, then closed too.
    await expect(page.getByRole('dialog', { name: names[0] })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await edit(names[1])
    await form.getByLabel(field).fill('Typed since')
    release()
    await expect(page.getByText(/saved\.$/)).toBeVisible()
    await expect(form.getByLabel(field)).toHaveValue('Typed since')
    // Its own save still closes it.
    api.on('PATCH', `/${view}/1002`, {
      body: { requirement: requirements[1], decision: decisions[1] },
    })
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(form).toHaveCount(0)
    expect(api.unhandled).toEqual([])
  })
}

test('a row handled late does not take the focus from where the owner went', async ({ page }) => {
  const requirements = manyRequirements(3)
  const proposed = { origin: 'agent', status: 'proposed' } as const
  const { api, stored } = await openDesign(page, {
    requirements,
    decisions: [decision(204, 'Mails?', proposed), decision(201, 'Which shape?')],
    verdicts: [verdict(1, 1001, 'not_met'), verdict(2, 1002, 'partial')],
    review: {
      findings: [],
      modelFindings: [
        viewFinding(71, { requirementId: 1001 }),
        viewFinding(72, { requirementId: 1003 }),
      ],
    },
  })
  let answer = hold()
  api
    .on('PATCH', '/requirement-verdicts/1', async () => {
      await answer.held
      return { body: { verdict: { ...stored.verdicts[0], resolution: 'done' } } }
    })
    .on('PATCH', '/design-findings/71', async () => {
      await answer.held
      return { body: { finding: { ...stored.review.modelFindings[0], resolution: 'done' } } }
    })
    .on('PATCH', '/decisions/204', async () => {
      await answer.held
      stored.decisions = stored.decisions.map((item) => ({ ...item, origin: 'owner' as const }))
      return { body: { decision: stored.decisions[0] } }
    })
  await page.goto(`${DESIGN_TAB}&list=review`)
  const elsewhere = page.getByRole('switch', { name: 'Show those done or ignored too' })
  for (const name of ['Verdicts to handle', 'Found in the views']) {
    answer = hold()
    const group = page.getByRole('region', { name })
    await expect(group.getByRole('listitem')).toHaveCount(2)
    await group
      .getByRole('button', { name: `Mark as done: “${requirements[0].statement}”` })
      .click()
    await elsewhere.focus()
    answer.release()
    await expect(group.getByRole('listitem')).toHaveCount(1)
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))
    await expect(elsewhere).toBeFocused()
  }

  answer = hold()
  await page.goto(`${DESIGN_TAB}&list=decisions`)
  await page.getByRole('button', { name: 'Keep “Mails?”' }).click()
  const search = page.getByRole('searchbox', { name: 'Search the decisions' })
  await search.focus()
  answer.release()
  await expect(page.getByRole('button', { name: 'Keep “Mails?”' })).toHaveCount(0)
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))
  await expect(search).toBeFocused()
  expect(api.unhandled).toEqual([])
})

test('Review: what to handle in three groups, counted, marked done or ignored, opened again', async ({
  page,
}) => {
  const requirements = manyRequirements(6)
  const [first, second, third, fourth] = requirements
  const { api } = await openDesign(page, {
    requirements,
    verdicts: [
      verdict(1, first.id, 'not_met'),
      verdict(2, second.id, 'met', { stale: true }),
      verdict(3, third.id, 'met'),
      verdict(4, fourth.id, 'partial', { resolution: 'done' }),
    ],
    review: {
      findings: [
        ...Array.from({ length: 200 }, (_, index) => ({
          kind: 'unserved_requirement' as const,
          decisionId: null,
          requirementId: 3000 + index,
          subject: `Requirement ${String(index + 1)}`,
        })),
        ...Array.from({ length: 100 }, (_, index) => ({
          kind: 'unlinked_requirement' as const,
          decisionId: null,
          requirementId: 3000 + index,
          subject: `Requirement ${String(index + 1)}`,
        })),
      ],
      modelFindings: [
        viewFinding(71, { requirementId: first.id, severity: 'low', comment: 'No view shows it.' }),
        viewFinding(72, {
          requirementId: second.id,
          severity: 'high',
          comment: 'The view contradicts it.',
        }),
        viewFinding(73, { requirementId: third.id, resolution: 'dismissed' }),
      ],
    },
  })
  await page.goto(`${DESIGN_TAB}&list=review`)
  // Two verdicts and two findings: neither what is met, nor handled, nor the records' own.
  await expect(views(page).getByRole('link', { name: 'Review 4' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 3 })).toHaveText([
    'Verdicts to handle',
    'Found in the views',
    'What the records say against themselves',
  ])
  const verdicts = page.getByRole('region', { name: 'Verdicts to handle' })
  const found = page.getByRole('region', { name: 'Found in the views' })
  const records = page.getByRole('region', { name: 'What the records say against themselves' })
  // Stale first, then the others; the most severe first.
  await expect(verdicts.getByRole('listitem')).toHaveText([/Stale/, /Not met/])
  await expect(found.getByRole('listitem')).toHaveText([/contradicts/, /No view shows/])

  // The records' own: a line for each kind, which unfolds.
  await expect(records.getByRole('button')).toHaveCount(2)
  await expect(records.getByText('Requirement 1', { exact: true })).toHaveCount(0)
  const kind = records.getByRole('button', { name: /^Requirements that must hold.* 200$/ })
  await kind.click()
  await expect(records.getByText('Requirement 1', { exact: true })).toBeVisible()
  await kind.click()
  await expectNoSeriousViolation(page)

  // Marked done, a row leaves, the counter follows and the focus goes to the next one.
  await verdicts.getByRole('button', { name: `Mark as done: “${second.statement}”` }).click()
  await expect(verdicts.getByRole('listitem')).toHaveCount(1)
  await expect(views(page).getByRole('link', { name: 'Review 3' })).toBeVisible()
  await expect(row(page, first.statement)).toBeFocused()
  await verdicts.getByRole('button', { name: `Ignore: “${first.statement}”` }).click()
  await expect(verdicts.getByText('No verdict to handle.')).toBeVisible()
  await expect(verdicts.getByRole('heading')).toBeFocused()
  await found.getByRole('button', { name: `Ignore: “${second.statement}”` }).click()
  await expect(found.getByRole('listitem')).toHaveCount(1)
  await expect(views(page).getByRole('link', { name: 'Review 1' })).toBeVisible()

  // Those handled show when asked for, after the open ones, and open again; a reload keeps it.
  await page.getByRole('switch', { name: 'Show those done or ignored too' }).click()
  await expect(page).toHaveURL(/handled=true/)
  await page.reload()
  await expect(verdicts.getByRole('listitem')).toHaveCount(3)
  await expect(found.getByRole('listitem')).toHaveCount(3)
  await verdicts.getByRole('button', { name: `Reopen: “${fourth.statement}”` }).click()
  await expect(verdicts.getByRole('listitem').first()).toContainText('Partly met')
  await expect(views(page).getByRole('link', { name: 'Review 2' })).toBeVisible()
  await expectNoSeriousViolation(page)

  // The sheet holds the evidence, and closes back onto the row.
  await row(page, fourth.statement).click()
  const sheet = page.getByRole('dialog', { name: fourth.statement })
  await expect(sheet.getByRole('link', { name: /assert-owner\.ts:4-18/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(row(page, fourth.statement)).toBeFocused()
  expect(api.unhandled).toEqual([])
})

test('a review of the views keeps its progress, and its failure, through the other views', async ({
  page,
}) => {
  const { api } = await openDesign(page, { requirements: manyRequirements(2) })
  const drawn = {
    ...architecture,
    diagrams: architecture.diagrams.slice(0, 1).map((diagram) => ({
      ...diagram,
      content: { kind: 'component' as const, elements: [], relations: [] },
    })),
  }
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  api
    .on('GET', '/architectures', { body: paginated([drawn]) })
    .on('GET', `/architectures/${String(ARCHITECTURE_ID)}`, { body: { architecture: drawn } })
    .on('POST', `/architectures/${String(ARCHITECTURE_ID)}/design-review`, async () => {
      await held
      return { status: 502, body: { error: { message: 'Refused' }, reason: 'rate_limit' } }
    })
  await page.goto(`${DESIGN_TAB}&list=review`)
  const start = page.getByRole('button', { name: 'Review the views' })
  await start.click()
  await expect(page.getByText('Reading Platform…')).toBeVisible()
  await views(page)
    .getByRole('link', { name: /^Decisions/ })
    .click()
  await expect(page.getByText('Reading Platform…')).toHaveCount(0)
  await views(page)
    .getByRole('link', { name: /^Review/ })
    .click()
  await expect(page.getByText('Reading Platform…')).toBeVisible()
  await expect(start).toBeDisabled()

  await views(page)
    .getByRole('link', { name: /^Decisions/ })
    .click()
  release()
  await views(page)
    .getByRole('link', { name: /^Review/ })
    .click()
  await expect(page.getByText('The review stopped.')).toBeVisible()
  await expect(start).toBeEnabled()
  expect(api.unhandled).toEqual([])
})

test('without a provider the buttons of Review lead to the settings', async ({ page }) => {
  await openDesign(page, { requirements: manyRequirements(2) })
  await page.addInitScript(() => {
    window.localStorage.removeItem('llm-provider')
  })
  await page.goto(`${DESIGN_TAB}&list=review`)
  for (const name of ['Judge the requirements', 'Review the views'])
    await expect(page.getByRole('link', { name })).toHaveAttribute('href', '/settings')
  await expect(page.getByText(/^Set your LLM provider in Settings first/)).toHaveCount(2)
})

test('at phone width nothing scrolls sideways but the list of views', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const requirements = manyRequirements(40)
  await openDesign(page, {
    requirements,
    decisions: [
      decision(204, 'Mails through a queue?', { origin: 'agent', status: 'proposed' }),
      decision(201, 'How are mails sent?'),
    ],
  })
  for (const view of ['requirements', 'decisions', 'rules', 'review']) {
    await page.goto(`${DESIGN_TAB}&list=${view}`)
    await expect(views(page).getByRole('link', { name: 'Requirements 40' })).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0)
    await expectNoSeriousViolation(page)
  }
})
