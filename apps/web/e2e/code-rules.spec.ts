// The Design tab's rules found in the code (behind `requirement-verdicts`, `design-records`,
// `code-maps` and `code-graph`): nothing while a flag is off; a review session opened by the
// owner, then one pass per module of its map run from the browser, its rules listed; a rule
// accepted through the requirement creation route, then linked to its code, and only then shown
// as a requirement; a rule dismissed with no request at all; the run stopped by the cap; the
// session ended on demand; and no serious accessibility violation on the way.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Locator, type Page, test } from '@playwright/test'

import type { Requirement } from '../src/lib/design-records'
import { PROJECT_ID } from './fixtures/code-graph'
import {
  nameRule,
  ownerRule,
  passAnswer,
  PROJECTS_MODULE,
  ruleModules,
  WEBHOOKS_MODULE,
} from './fixtures/code-rules'
import { estimate, link, PROVIDER, requirements, review } from './fixtures/requirement-verdicts'
import type { MockApi } from './support/mock-api'
import { openWorkspace } from './support/workspace'

const DESIGN_TAB = `/projects/${String(PROJECT_ID)}?tab=design`
const REQUIREMENTS = `/projects/${String(PROJECT_ID)}/requirements`
const RULE_MODULES = `/projects/${String(PROJECT_ID)}/requirement-reviews/rule-modules`
const REVIEWS = `/projects/${String(PROJECT_ID)}/requirement-reviews`
const PASSES = '/requirement-reviews/77/rule-proposals'

const paginated = <T>(data: readonly T[]) => ({
  data,
  meta: { page: 1, perPage: 100, total: data.length, lastPage: 1 },
})

/** What the mocked API holds of the project's review session, changed by the screen's writes. */
interface Session {
  open: { made: number; spentUsd: number } | null
  opened: unknown[]
  ended: boolean
}

/**
 * The Design tab with `flags`, its records, the reads of the verdicts and rule panels, and the
 * project's review session: opened by `POST`, read by `GET`, ended by `DELETE`.
 */
async function openDesign(
  page: Page,
  flags: readonly string[],
  stored: Requirement[],
): Promise<{ api: MockApi; session: Session }> {
  await page.addInitScript((provider) => {
    window.localStorage.setItem('llm-provider', JSON.stringify(provider))
  }, PROVIDER)
  const api = await openWorkspace(page, { flags: ['design-records', ...flags] })
  const session: Session = { open: null, opened: [], ended: false }
  api
    .on('GET', REQUIREMENTS, () => ({ body: paginated(stored) }))
    .on('GET', `/projects/${String(PROJECT_ID)}/decisions`, { body: paginated([]) })
    .on('GET', `/projects/${String(PROJECT_ID)}/design-review`, {
      body: { findings: [], modelFindings: [] },
    })
    .on('GET', `/projects/${String(PROJECT_ID)}/requirement-code-links`, {
      body: { codeMapId: 41, links: [] },
    })
    .on('GET', `/projects/${String(PROJECT_ID)}/requirement-verdicts`, { body: { verdicts: [] } })
    .on('GET', `/projects/${String(PROJECT_ID)}/requirement-reviews/estimate`, { body: estimate })
    .on('GET', RULE_MODULES, () => ({ body: ruleModules(session.open) }))
    .on('POST', REVIEWS, (_url, request) => {
      session.opened.push(request.postDataJSON())
      session.open = { made: 0, spentUsd: 0 }
      return { status: 201, body: { review: review(0, 0) } }
    })
    .on('GET', '/requirement-reviews/77', () => ({
      body: { review: review(0, session.open?.spentUsd ?? 0) },
    }))
    .on('DELETE', '/requirement-reviews/77', () => {
      session.ended = true
      session.open = null
      return { status: 204, body: null }
    })
  return { api, session }
}

/** Counts a pass in the mocked session, as the API does. */
function passed(session: Session) {
  if (session.open)
    session.open = { made: session.open.made + 1, spentUsd: session.open.spentUsd + 0.3 }
}

async function openSession(panel: Locator) {
  await panel.getByRole('button', { name: 'Open a review session' }).click()
  await expect(panel.getByRole('checkbox', { name: 'Projects' })).toBeVisible()
}

async function expectNoSeriousViolation(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(
    axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical'),
  ).toEqual([])
}

function createdRequirement(
  id: number,
  body: Pick<Requirement, 'statement' | 'category' | 'priority'>,
) {
  return {
    id,
    projectId: PROJECT_ID,
    measure: null,
    createdAt: '2026-12-20T09:00:00.000Z',
    updatedAt: '2026-12-20T09:00:00.000Z',
    ...body,
  } satisfies Requirement
}

for (const flags of [['requirement-verdicts'], ['code-graph']]) {
  test(`with only ${flags.join(', ')} on, no rule search is shown or read`, async ({ page }) => {
    const { api } = await openDesign(page, flags, [...requirements])
    await page.goto(DESIGN_TAB)
    await expect(page.getByText(requirements[0].statement)).toBeVisible()
    await expect(page.getByText('Rules found in the code')).toHaveCount(0)
    expect(api.calls.filter((call) => /rule-(modules|proposals)/.test(call))).toEqual([])
  })
}

test('a pass per module shows its rules; accepting stores one, dismissing stores nothing', async ({
  page,
}) => {
  const stored: Requirement[] = [...requirements]
  const { api, session } = await openDesign(page, ['requirement-verdicts', 'code-graph'], stored)
  const passes: unknown[] = []
  const created: unknown[] = []
  const linked: unknown[] = []
  api
    .on('POST', PASSES, (_url, request) => {
      const body = request.postDataJSON() as { moduleKey: string }
      passes.push(body)
      passed(session)
      return body.moduleKey === PROJECTS_MODULE
        ? { body: passAnswer(PROJECTS_MODULE, [nameRule, ownerRule], 1, 0.3) }
        : { body: passAnswer(WEBHOOKS_MODULE, [], 2, 0.6) }
    })
    .on('POST', REQUIREMENTS, (_url, request) => {
      const body = request.postDataJSON() as Pick<
        Requirement,
        'statement' | 'category' | 'priority'
      >
      created.push(body)
      const requirement = createdRequirement(21, body)
      stored.push(requirement)
      return { status: 201, body: { requirement } }
    })
    .on('POST', '/requirements/21/code-links', (_url, request) => {
      const { codeKey } = request.postDataJSON() as { codeKey: string }
      linked.push(codeKey)
      return {
        status: 201,
        body: { link: link(31, 21, codeKey, 'confirmed', { origin: 'owner' }) },
      }
    })
  await page.goto(DESIGN_TAB)

  // Before the session: the most one module's pass may cost, the cap, who pays.
  const panel = page.getByRole('region', { name: 'Rules found in the code' })
  await expect(panel.getByText('$0.30 (84,000 tokens)')).toBeVisible()
  await expect(panel.getByLabel('Cap')).toHaveValue(/5\.00/)
  await expect(panel.getByText(/no model is called yet/)).toBeVisible()
  await expectNoSeriousViolation(page)
  await openSession(panel)
  expect(session.opened).toEqual([{ provider: PROVIDER, capUsd: 5 }])

  // In the session: the modules with something to read, all picked, what they may cost.
  await expect(panel.getByRole('checkbox', { name: 'Projects' })).toBeChecked()
  await expect(panel.getByRole('checkbox', { name: 'Webhooks' })).toBeChecked()
  await expect(panel.getByRole('checkbox', { name: 'Health' })).toHaveCount(0)
  await expect(panel.getByText(/1 module has no validator, guard, route or job/)).toBeVisible()
  await expect(panel.getByText('$0.60 (168,000 tokens)')).toBeVisible()
  await expect(panel.getByText('This cap covers every module picked, at worst.')).toBeVisible()
  await expectNoSeriousViolation(page)

  await panel.getByRole('button', { name: 'Find rules in the code' }).click()
  await expect(panel.getByText('2 modules read.', { exact: false })).toBeVisible()
  // One request per module, in order, with the session's provider; the session stays open.
  expect(passes).toEqual([
    { moduleKey: PROJECTS_MODULE, provider: PROVIDER, locale: 'en' },
    { moduleKey: WEBHOOKS_MODULE, provider: PROVIDER, locale: 'en' },
  ])
  expect(session.ended).toBe(false)
  await expect(panel.getByText(/2 of 60 module passes made/)).toBeVisible()

  // The rules, grouped by module, each with its evidence on GitHub; the page says they are lost.
  await expect(panel.getByRole('heading', { name: 'Projects (2)' })).toBeVisible()
  await expect(panel.getByText(nameRule.statement)).toBeVisible()
  await expect(panel.getByText(/These proposals live in this page only/)).toBeVisible()
  await expect(
    panel.getByRole('link', { name: 'apps/api/app/projects/validators/projects-input.ts:8-12' }),
  ).toHaveAttribute('href', /#L8-L12$/)
  await expectNoSeriousViolation(page)

  // Dismissing a rule asks nothing of the API.
  const before = api.calls.length
  await panel.getByRole('button', { name: `Dismiss “${ownerRule.statement}”` }).click()
  await expect(panel.getByText(ownerRule.statement)).toHaveCount(0)
  expect(api.calls.slice(before).filter((call) => !call.startsWith('GET '))).toEqual([])
  expect(created).toEqual([])

  // Not a requirement until accepted: then created, linked, and listed with the requirements.
  const requirementsList = page.getByRole('list', { name: 'Requirements', exact: true })
  await expect(requirementsList.getByText(nameRule.statement)).toHaveCount(0)
  await panel.getByRole('button', { name: `Accept “${nameRule.statement}”` }).click()
  await expect(page.getByText('Requirement added.')).toBeVisible()
  expect(created).toEqual([
    { statement: nameRule.statement, category: 'functional', priority: 'must' },
  ])
  expect(linked).toEqual(nameRule.codeKeys)
  await expect(panel.getByText(nameRule.statement)).toHaveCount(0)
  await expect(requirementsList.getByText(nameRule.statement)).toBeVisible()

  // The session is ended on demand.
  await panel.getByRole('button', { name: 'End the session' }).click()
  await expect.poll(() => session.ended).toBe(true)
  await expect(panel.getByRole('button', { name: 'Open a review session' })).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('a code link refused after the requirement is created is said, and the requirement stays', async ({
  page,
}) => {
  const stored: Requirement[] = [...requirements]
  const { api, session } = await openDesign(page, ['requirement-verdicts', 'code-graph'], stored)
  api
    .on('POST', PASSES, () => {
      passed(session)
      return { body: passAnswer(PROJECTS_MODULE, [nameRule], 1, 0.3) }
    })
    .on('POST', REQUIREMENTS, () => {
      const requirement = createdRequirement(22, nameRule)
      stored.push(requirement)
      return { status: 201, body: { requirement } }
    })
    .on('POST', '/requirements/22/code-links', {
      status: 422,
      body: { error: { message: 'This code key names no node of the newest map' } },
    })
  await page.goto(DESIGN_TAB)
  const panel = page.getByRole('region', { name: 'Rules found in the code' })
  await openSession(panel)
  await panel.getByRole('checkbox', { name: 'Webhooks' }).click()
  await panel.getByRole('button', { name: 'Find rules in the code' }).click()
  await panel.getByRole('button', { name: `Accept “${nameRule.statement}”` }).click()
  await expect(
    page.getByText(/Requirement added, but 1 code link could not be added/),
  ).toBeVisible()
  await expect(panel.getByText(nameRule.statement)).toHaveCount(0)
  await expect(
    page.getByRole('list', { name: 'Requirements', exact: true }).getByText(nameRule.statement),
  ).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('the cap stops the run before the next module', async ({ page }) => {
  const { api, session } = await openDesign(
    page,
    ['requirement-verdicts', 'code-graph'],
    [...requirements],
  )
  const asked: string[] = []
  api.on('POST', PASSES, (_url, request) => {
    const { moduleKey } = request.postDataJSON() as { moduleKey: string }
    asked.push(moduleKey)
    if (moduleKey === WEBHOOKS_MODULE)
      return {
        status: 409,
        body: {
          error: {
            message: 'The next rule pass could pass the cap of this review',
            code: 'cap_reached',
          },
        },
      }
    passed(session)
    return { body: passAnswer(PROJECTS_MODULE, [nameRule], 1, 0.3) }
  })
  await page.goto(DESIGN_TAB)
  const panel = page.getByRole('region', { name: 'Rules found in the code' })
  await openSession(panel)
  await panel.getByRole('button', { name: 'Find rules in the code' }).click()
  await expect(
    panel.getByText(/^The cap is reached: the search stopped before a call that could pass it\./),
  ).toBeVisible()
  // The second module was asked once: a cap reached is never asked again.
  expect(asked).toEqual([PROJECTS_MODULE, WEBHOOKS_MODULE])
  // The rules found before the cap stay listed.
  await expect(panel.getByText(nameRule.statement)).toBeVisible()
  await expectNoSeriousViolation(page)
  expect(api.unhandled).toEqual([])
})

test('an opening refused for the map’s state says why, and lists no module', async ({ page }) => {
  const { api } = await openDesign(page, ['requirement-verdicts', 'code-graph'], [...requirements])
  api.on('POST', REVIEWS, {
    status: 409,
    body: { error: { message: 'The map names no GitHub repository', code: 'no_repository' } },
  })
  await page.goto(DESIGN_TAB)
  const panel = page.getByRole('region', { name: 'Rules found in the code' })
  await panel.getByRole('button', { name: 'Open a review session' }).click()
  await expect(
    panel.getByText('The newest code map names no GitHub repository to read.'),
  ).toBeVisible()
  await expect(panel.getByRole('checkbox')).toHaveCount(0)
  expect(api.calls.filter((call) => call.includes('rule-proposals'))).toEqual([])
  expect(api.unhandled).toEqual([])
})
