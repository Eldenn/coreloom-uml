// The Design tab's rules found in the code (behind `requirement-verdicts`, `design-records`,
// `code-maps` and `code-graph`): nothing while a flag is off; a run started on the modules picked
// (a job: the page only reads its state), its progress with a Stop, then the stored proposals to
// sort: by module, searched, filtered, folded, selected, then accepted or deleted by batch or one by
// one; the same after a reload; a start refused said; the verdicts' review held while a run is under
// way; and no serious accessibility violation.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Locator, type Page, test } from '@playwright/test'

import type { AiRun } from '../src/lib/ai-runs'
import type { RuleModules, RuleProposal } from '../src/lib/code-rule-passes'
import type { Requirement } from '../src/lib/design-records'
import { PROJECT_ID } from './fixtures/code-graph'
import {
  manyRules,
  nameRule,
  olderRule,
  ownerRule,
  PROJECTS_MODULE,
  ruleModules,
  run,
  WEBHOOKS_MODULE,
} from './fixtures/code-rules'
import { manyRequirements } from './fixtures/design'
import { estimate, PROVIDER, requirements } from './fixtures/requirement-verdicts'
import type { MockApi } from './support/mock-api'
import { openWorkspace } from './support/workspace'

const PROJECT = `/projects/${String(PROJECT_ID)}`
const DESIGN_TAB = `${PROJECT}?tab=design`
const REVIEW = `${DESIGN_TAB}&list=review`
const RULES = `${DESIGN_TAB}&list=rules`
const REQUIREMENTS = `${PROJECT}/requirements`
const RUNS = `${PROJECT}/code-rule-runs`
const PROPOSALS = `${PROJECT}/code-rule-proposals`
const ON = ['requirement-verdicts', 'code-graph']
/** A run's state is read again every few seconds: what follows a change of it waits longer. */
const POLLED = { timeout: 15_000 }

const paginated = <T>(rows: readonly T[], url?: URL) => {
  const page = Number(url?.searchParams.get('page') ?? 1)
  return {
    data: rows.slice((page - 1) * 100, page * 100),
    meta: {
      page,
      perPage: 100,
      total: rows.length,
      lastPage: Math.max(1, Math.ceil(rows.length / 100)),
    },
  }
}

/** What the mocked API holds of the project's runs and stored proposals. */
interface Stored {
  runs: AiRun[]
  proposals: RuleProposal[]
  requirements: Requirement[]
  started: unknown[]
  cancelled: number[]
  accepted: number[]
  /** The ids of each batch, one entry a request. */
  acceptedMany: number[][]
  deletedMany: number[][]
  deleted: number[]
}

/** The requirement the API makes of an accepted rule. */
const requirementOf = (rule: RuleProposal, id: number): Requirement => ({
  id,
  projectId: PROJECT_ID,
  statement: rule.statement,
  category: rule.category,
  priority: rule.priority,
  measure: null,
  createdAt: '2026-12-20T09:00:00.000Z',
  updatedAt: '2026-12-20T09:00:00.000Z',
})

/** The Design tab with `flags`, its records, the runs and the proposals the API holds. */
async function openDesign(
  page: Page,
  flags: readonly string[],
  held: Partial<Pick<Stored, 'runs' | 'proposals' | 'requirements'>> & {
    modules?: RuleModules
    provider?: null
  } = {},
): Promise<{ api: MockApi; stored: Stored }> {
  if (held.provider !== null)
    await page.addInitScript((provider) => {
      window.localStorage.setItem('llm-provider', JSON.stringify(provider))
    }, PROVIDER)
  const api = await openWorkspace(page, { flags: ['design-records', ...flags] })
  const stored: Stored = {
    runs: held.runs ?? [],
    proposals: held.proposals ?? [],
    requirements: held.requirements ?? [...requirements],
    started: [],
    cancelled: [],
    accepted: [],
    acceptedMany: [],
    deletedMany: [],
    deleted: [],
  }
  api
    .on('GET', REQUIREMENTS, (url) => ({ body: paginated(stored.requirements, url) }))
    .on('GET', `${PROJECT}/decisions`, { body: paginated([]) })
    .on('GET', `${PROJECT}/design-review`, { body: { findings: [], modelFindings: [] } })
    .on('GET', `${PROJECT}/requirement-code-links`, { body: { codeMapId: 41, links: [] } })
    .on('GET', `${PROJECT}/requirement-verdicts`, { body: { verdicts: [] } })
    .on('GET', '/account/deprecated-calls', { body: { calls: [] } })
    .on('GET', `${PROJECT}/requirement-reviews/estimate`, { body: estimate })
    .on('GET', `${PROJECT}/requirement-reviews/rule-modules`, {
      body: held.modules ?? ruleModules,
    })
    .on('GET', `${PROJECT}/ai-runs`, (url) => ({
      body: { data: stored.runs.filter((item) => item.kind === url.searchParams.get('kind')) },
    }))
    .on('GET', PROPOSALS, () => ({ body: { data: stored.proposals } }))
    .on('POST', RUNS, (_url, request) => {
      const body = request.postDataJSON() as { moduleKeys: string[] }
      stored.started.push(body)
      stored.runs = [run('queued', 0, body.moduleKeys.length)]
      return { status: 201, body: stored.runs[0] }
    })
    .on('POST', /^\/ai-runs\/\d+\/cancel$/, (url) => {
      stored.cancelled.push(Number(url.pathname.split('/').at(-2)))
      stored.runs = stored.runs.map((item) => ({ ...item, cancelRequested: true }))
      return { status: 204, body: null }
    })
    .on('POST', `${PROPOSALS}/accept`, (_url, request) => {
      const { ids } = request.postDataJSON() as { ids: number[] }
      stored.acceptedMany.push(ids)
      const found = stored.proposals.filter((item) => ids.includes(item.id))
      if (stored.requirements.length + found.length > 500)
        return { status: 409, body: { error: { message: 'Requirements limit reached' } } }
      stored.proposals = stored.proposals.filter((item) => !ids.includes(item.id))
      stored.requirements = [
        ...stored.requirements,
        ...found.map((item) => requirementOf(item, 10_000 + item.id)),
      ]
      return {
        body: {
          accepted: found.length,
          missing: ids.length - found.length,
          linked: found.length,
          leftOut: 0,
        },
      }
    })
    .on('POST', `${PROPOSALS}/delete`, (_url, request) => {
      const { ids } = request.postDataJSON() as { ids: number[] }
      stored.deletedMany.push(ids)
      const before = stored.proposals.length
      stored.proposals = stored.proposals.filter((item) => !ids.includes(item.id))
      return { body: { deleted: before - stored.proposals.length } }
    })
    .on('DELETE', /^\/code-rule-proposals\/\d+$/, (url) => {
      const id = Number(url.pathname.split('/').at(-1))
      stored.deleted.push(id)
      stored.proposals = stored.proposals.filter((item) => item.id !== id)
      return { status: 204, body: null }
    })
    .on('POST', /^\/code-rule-proposals\/\d+\/accept$/, (url) => {
      const id = Number(url.pathname.split('/').at(-2))
      const proposal = stored.proposals.find((item) => item.id === id)
      if (!proposal) return { status: 404, body: { error: { message: 'Rule proposal not found' } } }
      stored.accepted.push(id)
      stored.proposals = stored.proposals.filter((item) => item.id !== id)
      stored.requirements.push(requirementOf(proposal, 21))
      return {
        status: 201,
        body: { requirementId: 21, linked: proposal.codeKeys.length, leftOut: 0 },
      }
    })
  return { api, stored }
}

const view = (page: Page) => page.getByRole('region', { name: 'Rules found in the code' })
const row = (page: Page, statement: string) =>
  view(page).getByRole('button', { name: statement, exact: true })
const tick = (page: Page, statement: string) =>
  view(page).getByRole('checkbox', { name: `Select “${statement}”`, exact: true })
const bar = (page: Page) => page.getByRole('group', { name: 'Bulk actions' })

/** Opens the settings of a run; its button is held while a run is under way. */
async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Read the code' }).click()
  const settings = page.getByRole('dialog', { name: 'Read the code' })
  await expect(settings).toBeVisible()
  return settings
}

async function openRule(page: Page, statement: string) {
  await row(page, statement).click()
  const sheet = page.getByRole('dialog', { name: statement })
  await expect(sheet).toBeVisible()
  return sheet
}

async function expectNoSeriousViolation(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(
    axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical'),
  ).toEqual([])
}

for (const flags of [['requirement-verdicts'], ['code-graph']]) {
  test(`with only ${flags.join(', ')} on, no rule search is shown or read`, async ({ page }) => {
    const { api } = await openDesign(page, flags)
    await page.goto(DESIGN_TAB)
    await expect(page.getByText(requirements[0].statement)).toBeVisible()
    await expect(page.getByRole('link', { name: /^Rules to sort/ })).toHaveCount(0)
    // Asked by its address all the same, the view is not there.
    await page.goto(RULES)
    await expect(page.getByText(requirements[0].statement)).toBeVisible()
    await expect(page.getByText('Rules found in the code')).toHaveCount(0)
    expect(api.calls.filter((call) => /rule-modules|code-rule|kind=code_rules/.test(call))).toEqual(
      [],
    )
  })
}

test('a run started shows its progress, then the stored proposals', async ({ page }) => {
  const { api, stored } = await openDesign(page, ON)
  await page.goto(RULES)
  await expect(page.getByText('No rule to sort')).toBeVisible()
  const settings = await openSettings(page)

  // Before a run: the modules with something to read, all picked, what they may cost, the cap.
  await expect(settings.getByRole('checkbox', { name: 'Projects' })).toBeChecked()
  await expect(settings.getByRole('checkbox', { name: 'Webhooks' })).toBeChecked()
  await expect(settings.getByRole('checkbox', { name: 'Health' })).toHaveCount(0)
  await expect(settings.getByText(/1 module has no validator, guard, route or job/)).toBeVisible()
  await expect(settings.getByText('$0.30 (84,000 tokens)')).toBeVisible()
  await expect(settings.getByText('$0.60 (168,000 tokens)')).toBeVisible()
  await expect(settings.getByText('This cap covers every module picked, at worst.')).toBeVisible()
  await expect(settings.getByLabel('Cap')).toHaveValue(/5\.00/)
  // No session on screen any more.
  await expect(settings.getByText(/session/i)).toHaveCount(0)
  await expectNoSeriousViolation(page)

  await settings.getByRole('button', { name: 'Find rules in the code' }).click()
  await expect
    .poll(() => stored.started)
    .toEqual([
      {
        moduleKeys: [PROJECTS_MODULE, WEBHOOKS_MODULE],
        provider: PROVIDER,
        capUsd: 5,
        locale: 'en',
      },
    ])
  // Queued, then running: the settings close, their button is held, the progress shows with a Stop.
  await expect(settings).toHaveCount(0)
  const panel = view(page)
  await expect(panel.getByText('Waiting to start…')).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Read the code' })).toBeDisabled()
  await expect(
    panel.getByRole('heading', { name: 'Rules found in the code', exact: true }),
  ).toBeFocused()
  stored.runs = [run('running', 1, 2)]
  stored.proposals = [nameRule, ownerRule]
  await expect(panel.getByText('Modules read: 1 of 2')).toBeVisible(POLLED)
  // What a module found shows as soon as it is stored.
  await expect(row(page, nameRule.statement)).toBeVisible()
  await expectNoSeriousViolation(page)

  await panel.getByRole('button', { name: 'Stop' }).click()
  await expect.poll(() => stored.cancelled).toEqual([91])
  await expect(panel.getByText('Stopping after the call under way…')).toBeVisible()
  stored.runs = [run('cancelled', 1, 2)]
  await expect(panel.getByText('You stopped this run.', { exact: false })).toBeVisible(POLLED)
  await expect(panel.getByRole('button', { name: 'Stop' })).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Read the code' })).toBeEnabled()

  // The proposals, grouped by module; they are kept. Each has its evidence on GitHub in its sheet.
  await expect(panel.getByRole('heading', { name: 'Projects (2)' })).toBeVisible()
  await expect(panel.getByText(/kept until you accept or delete them/)).toBeVisible()
  await expect(panel.getByText(/live in this page only/)).toHaveCount(0)
  const sheet = await openRule(page, nameRule.statement)
  const accept = sheet.getByRole('button', { name: `Accept “${nameRule.statement}”` })
  await expect(accept).toHaveAccessibleDescription(
    /Accepted, it becomes a requirement your coding agents read/,
  )
  await expect(
    sheet.getByRole('link', { name: 'apps/api/app/projects/validators/projects-input.ts:8-12' }),
  ).toHaveAttribute('href', /#L8-L12$/)
  await expectNoSeriousViolation(page)
  await page.keyboard.press('Escape')

  // Not a requirement until accepted: then created by the API, and listed with the requirements.
  const views = page.getByRole('navigation', { name: 'Views of the design' })
  const requirementsList = page.getByRole('list', { name: 'Requirements', exact: true })
  await views.getByRole('link', { name: 'Requirements 3' }).click()
  await expect(requirementsList.getByText(requirements[0].statement)).toBeVisible()
  await expect(requirementsList.getByText(nameRule.statement)).toHaveCount(0)
  await views.getByRole('link', { name: 'Rules to sort 2' }).click()
  await openRule(page, nameRule.statement)
  await accept.click()
  await expect(page.getByText('Requirement added.')).toBeVisible()
  expect(stored.accepted).toEqual([nameRule.id])
  await expect(sheet).toHaveCount(0)
  await expect(row(page, nameRule.statement)).toHaveCount(0)
  await expect(row(page, ownerRule.statement)).toBeFocused()
  await views.getByRole('link', { name: 'Requirements 4' }).click()
  await expect(requirementsList.getByText(nameRule.statement)).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('a proposal deleted disappears; deleting them all asks first', async ({ page }) => {
  const { api, stored } = await openDesign(page, ON, {
    proposals: [nameRule, ownerRule, olderRule],
  })
  await page.goto(RULES)
  await expect(page.getByRole('link', { name: 'Rules to sort 3' })).toBeVisible()

  const sheet = await openRule(page, ownerRule.statement)
  await sheet.getByRole('button', { name: `Delete “${ownerRule.statement}”` }).click()
  await expect(page.getByText('Delete this rule?')).toBeVisible()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(row(page, ownerRule.statement)).toHaveCount(0)
  expect(stored.deleted).toEqual([ownerRule.id])
  await expect(row(page, nameRule.statement)).toBeVisible()

  // All of them: selected, then deleted. It asks first, nothing is deleted until confirmed.
  await page.getByRole('checkbox', { name: 'Select the 2 rules shown' }).click()
  await bar(page).getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Delete the 2 rules selected?')).toBeVisible()
  await expect(page.getByText(/They cannot be brought back/)).toBeVisible()
  await expectNoSeriousViolation(page)
  expect(stored.deletedMany).toEqual([])
  await expect(row(page, nameRule.statement)).toBeVisible()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('2 rules deleted.')).toBeVisible()
  await expect(page.getByText('No rule to sort')).toBeVisible()
  expect(stored.deletedMany).toEqual([[nameRule.id, olderRule.id]])
  expect(stored.requirements).toHaveLength(requirements.length)
  await expect(
    page.getByRole('heading', { name: 'Rules found in the code', exact: true }),
  ).toBeFocused()
  expect(api.unhandled).toEqual([])
})

test('a rule accepted late leaves the next sheet, and the focus, as they are', async ({ page }) => {
  const { rules, ruleModules: modules } = manyRules(10, 2)
  const { api, stored } = await openDesign(page, ON, { proposals: rules, modules })
  let release: () => void = () => undefined
  api.on('POST', /^\/code-rule-proposals\/\d+\/accept$/, async (url) => {
    await new Promise<void>((resolve) => {
      release = resolve
    })
    const id = Number(url.pathname.split('/').at(-2))
    stored.accepted.push(id)
    stored.proposals = stored.proposals.filter((item) => item.id !== id)
    return { status: 201, body: { requirementId: 21, linked: 0, leftOut: 0 } }
  })
  /** Accepts a rule, then closes its sheet without waiting for the answer. */
  const acceptAndLeave = async (index: number) => {
    const sheet = await openRule(page, rules[index].statement)
    const asked = page.waitForRequest((request) => request.url().endsWith('/accept'))
    await sheet.getByRole('button', { name: /^Accept/ }).click()
    await asked
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await expect(row(page, rules[index].statement)).toBeFocused()
  }
  await page.goto(RULES)

  // The next rule is open when the answer comes: it stays open, with the focus.
  await acceptAndLeave(0)
  const next = await openRule(page, rules[1].statement)
  await expect(next).toBeFocused()
  release()
  await expect(page.getByText('Requirement added.')).toBeVisible()
  await expect(next).toBeFocused()
  await expect(page).toHaveURL(new RegExp(`item=${String(rules[1].id)}`))
  await page.keyboard.press('Escape')
  await expect(row(page, rules[1].statement)).toBeFocused()
  await expect(row(page, rules[0].statement)).toHaveCount(0)

  // Nothing is open: the row that had the focus is gone, the one now at its place takes it.
  await acceptAndLeave(1)
  release()
  await expect(row(page, rules[1].statement)).toHaveCount(0)
  await expect(row(page, rules[2].statement)).toBeFocused()

  // The owner went on to type: the focus stays in the field.
  await acceptAndLeave(2)
  const search = page.getByRole('searchbox', { name: 'Search the rules' })
  await search.focus()
  release()
  await expect(row(page, rules[2].statement)).toHaveCount(0)
  await expect(search).toBeFocused()
  expect(api.unhandled).toEqual([])
})

test('a rule accepted late does not bring the owner back from another page', async ({ page }) => {
  const { rules, ruleModules: modules } = manyRules(4, 2)
  const { api } = await openDesign(page, ON, { proposals: rules, modules })
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  api.on('POST', /^\/code-rule-proposals\/\d+\/accept$/, async () => {
    await held
    return { status: 201, body: { requirementId: 21, linked: 0, leftOut: 0 } }
  })
  await page.goto(RULES)
  const sheet = await openRule(page, rules[0].statement)
  await sheet.getByRole('button', { name: /^Accept/ }).click()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await page.getByRole('link', { name: 'Architectures', exact: true }).first().click()
  await expect(page).toHaveURL(/\/architectures$/)
  const title = page.getByRole('heading', { name: 'Architectures', level: 1 })
  await expect(title).toBeVisible()
  release()
  await expect(page.getByText('Requirement added.')).toBeVisible()
  await expect(page).toHaveURL(/\/architectures$/)
  await expect(title).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('a rule a filter hid leaves the selection for good; folding and reading again do not', async ({
  page,
}) => {
  const { rules, ruleModules: modules } = manyRules(10, 2)
  const { api, stored } = await openDesign(page, ON, { proposals: rules, modules })
  await page.goto(RULES)
  for (const index of [0, 1, 2]) await tick(page, rules[index].statement).click()
  await expect(bar(page)).toContainText('3 selected')
  await page.getByRole('button', { name: 'Fold all' }).click()
  await page.getByRole('button', { name: 'Unfold all' }).click()
  await expect(bar(page)).toContainText('3 selected')
  // One accepted alone: the list is read again, the others stay selected.
  const sheet = await openRule(page, rules[0].statement)
  await sheet.getByRole('button', { name: /^Accept/ }).click()
  await expect(row(page, rules[0].statement)).toHaveCount(0)
  await expect(bar(page)).toContainText('2 selected')

  const search = page.getByRole('searchbox', { name: 'Search the rules' })
  await search.fill(rules[1].statement)
  await expect(bar(page)).toContainText('1 selected')
  await search.fill('')
  await expect(row(page, rules[2].statement)).toBeVisible()
  await expect(bar(page)).toContainText('1 selected')
  await expect(tick(page, rules[2].statement)).not.toBeChecked()

  // Deleted elsewhere meanwhile: none was, in words.
  api.on('POST', `${PROPOSALS}/delete`, () => {
    stored.proposals = stored.proposals.filter((item) => item.id !== rules[1].id)
    return { body: { deleted: 0 } }
  })
  await bar(page).getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(
    page.getByText('No rule deleted. 1 was already accepted or deleted elsewhere.'),
  ).toBeVisible()
  expect(api.unhandled).toEqual([])
})

for (const action of ['Accept', 'Delete'] as const) {
  test(`a batch that ends late (${action}) leaves the caret where the owner types`, async ({
    page,
  }) => {
    const { rules, ruleModules: modules } = manyRules(10, 2)
    const { api, stored } = await openDesign(page, ON, { proposals: rules, modules })
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    api.on('POST', `${PROPOSALS}/${action.toLowerCase()}`, async () => {
      await held
      stored.proposals = stored.proposals.filter((item) => item.id !== rules[0].id)
      return { body: { accepted: 1, deleted: 1, missing: 0, linked: 0, leftOut: 0 } }
    })
    await page.goto(RULES)
    await tick(page, rules[0].statement).click()
    await bar(page).getByRole('button', { name: action }).click()
    if (action === 'Delete')
      await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    const search = page.getByRole('searchbox', { name: 'Search the rules' })
    await search.focus()
    release()
    await expect(bar(page)).toHaveCount(0)
    await expect(row(page, rules[0].statement)).toHaveCount(0)
    await page.keyboard.type('owner')
    await expect(search).toHaveValue('owner')
    await expect(search).toBeFocused()
    expect(api.unhandled).toEqual([])
  })
}

test('after a batch confirmed in its question, the focus is on the next row', async ({ page }) => {
  const { rules, ruleModules: modules } = manyRules(10, 2)
  const { api } = await openDesign(page, ON, { proposals: rules, modules })
  await page.goto(RULES)
  await tick(page, rules[0].statement).click()
  await bar(page).getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(row(page, rules[0].statement)).toHaveCount(0)
  await expect(row(page, rules[1].statement)).toBeFocused()
  expect(api.unhandled).toEqual([])
})

test('accepting rules does not read the modules again: that route is limited', async ({ page }) => {
  const { rules, ruleModules: modules } = manyRules(10, 2)
  const { api } = await openDesign(page, ON, { proposals: rules, modules })
  const reads = (path: string) => api.calls.filter((call) => call.includes(path)).length
  await page.goto(RULES)
  await expect(row(page, rules[0].statement)).toBeVisible()
  await expect.poll(() => reads('rule-modules')).toBe(1)
  const verdictReads = reads('/requirement-verdicts')
  await tick(page, rules[0].statement).click()
  await bar(page).getByRole('button', { name: 'Accept' }).click()
  await expect(page.getByText('1 requirement added.')).toBeVisible()
  await expect(row(page, rules[0].statement)).toHaveCount(0)
  const sheet = await openRule(page, rules[1].statement)
  await sheet.getByRole('button', { name: /^Accept/ }).click()
  await expect(row(page, rules[1].statement)).toHaveCount(0)
  // The verdicts are, each time.
  await expect.poll(() => reads('/requirement-verdicts')).toBe(verdictReads + 2)
  expect(reads('rule-modules')).toBe(1)
  expect(api.unhandled).toEqual([])
})

test('reloading the page keeps the proposals', async ({ page }) => {
  const { api } = await openDesign(page, ON, {
    runs: [run('done', 1, 2, 'cap_reached')],
    proposals: [nameRule, olderRule],
  })
  await page.goto(RULES)
  const panel = view(page)
  for (const _visit of [1, 2]) {
    // The last run's state, with why it ended as it did.
    await expect(panel.getByText('Modules read: 1 of 2')).toBeVisible()
    await expect(panel.getByText(/^The cap is reached/)).toBeVisible()
    await expect(panel.getByText(nameRule.statement)).toBeVisible()
    await expect(panel.getByRole('heading', { name: 'Webhooks (1)' })).toBeVisible()
    await page.reload()
  }
  // A proposal read at an older commit than the newest map's says so; the others do not.
  await expect(panel.getByText('Older commit')).toHaveCount(1)
  const sheet = await openRule(page, olderRule.statement)
  await expect(sheet.getByText(/older commit than the newest code map/)).toBeVisible()
  await expectNoSeriousViolation(page)
  expect(api.unhandled).toEqual([])
})

test('a start refused says why', async ({ page }) => {
  const { api } = await openDesign(page, ON)
  api.on('POST', RUNS, {
    status: 409,
    body: { error: { message: 'The map names no GitHub repository', code: 'no_repository' } },
  })
  await page.goto(RULES)
  const panel = await openSettings(page)
  await panel.getByRole('button', { name: 'Find rules in the code' }).click()
  await expect(
    panel.getByText('The newest code map names no GitHub repository to read.'),
  ).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Find rules in the code' })).toBeEnabled()
  expect(api.unhandled).toEqual([])
})

test('the verdicts wait while a run for rules is under way, and the reverse', async ({ page }) => {
  const { api, stored } = await openDesign(page, ON, { runs: [run('running', 0, 2)] })
  await page.goto(REVIEW)
  const judge = page.getByRole('button', { name: 'Judge the requirements' })
  await expect(judge).toBeDisabled()
  await expect(page.getByText(/A search for rules in the code is running/)).toBeVisible()
  stored.runs = [run('done', 2, 2)]
  await expect(judge).toBeEnabled(POLLED)

  // A review waits or runs: the search cannot start, and says why.
  stored.runs = [run('running', 1, 3, null, { id: 92, kind: 'requirement_verdicts' })]
  await page.goto(RULES)
  const read = page.getByRole('button', { name: 'Read the code' })
  await expect(read).toBeDisabled()
  await expect(
    page.getByText('A review of the requirements is running: wait for it to end, or stop it.'),
  ).toBeVisible()
  stored.runs = [run('done', 3, 3, null, { id: 92, kind: 'requirement_verdicts' })]
  await expect(read).toBeEnabled(POLLED)
  expect(api.unhandled).toEqual([])
})

/** How many rows the list holds, drawn or not: rules and modules' headings. */
async function expectRows(page: Page, count: number) {
  await expect(view(page).getByRole('listitem').first()).toHaveAttribute(
    'aria-setsize',
    String(count),
  )
}

/** Whether what is at the middle of `target` is `target` itself: nothing covers it. */
async function expectOnTop(target: Locator) {
  await expect(target).toBeInViewport({ ratio: 1 })
  expect(
    await target.evaluate((element) => {
      const box = element.getBoundingClientRect()
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      return top !== null && element.contains(top)
    }),
  ).toBe(true)
}

test('500 rules: a few rows drawn, folded, selected by module, by range or all shown', async ({
  page,
}) => {
  const { rules, ruleModules: modules } = manyRules(500)
  const { api } = await openDesign(page, ON, { proposals: rules, modules })
  await page.goto(RULES)
  await expectRows(page, 505)
  expect(await view(page).getByRole('listitem').count()).toBeLessThan(80)

  // One click folds every module, a second one selects a whole module.
  await page.getByRole('button', { name: 'Fold all' }).click()
  await expectRows(page, 5)
  const webhooks = page.getByRole('checkbox', { name: 'Select the rules of Webhooks' })
  await webhooks.click()
  await expect(webhooks).toBeChecked()
  await expect(bar(page)).toContainText('100 selected · room for 497')
  await expect(view(page).getByText('100 selected', { exact: true })).toBeVisible()
  const everything = page.getByRole('checkbox', { name: 'Select the 500 rules shown' })
  await expect(everything).toHaveAttribute('aria-checked', 'mixed')

  // Unfolded, one rule out: the module's box is mixed. Folding deselects nothing.
  await page.getByRole('button', { name: 'Webhooks (100)' }).click()
  await expectRows(page, 105)
  await tick(page, rules[100].statement).click()
  await expect(webhooks).toHaveAttribute('aria-checked', 'mixed')
  await page.getByRole('button', { name: 'Webhooks (100)' }).click()
  await expect(bar(page)).toContainText('99 selected')
  await webhooks.click()
  await expect(bar(page)).toContainText('100 selected')
  await webhooks.click()
  await expect(bar(page)).toHaveCount(0)

  // Shift and a click take the range between, whichever way it goes.
  await page.getByRole('button', { name: 'Unfold all' }).click()
  await expect(page.getByRole('button', { name: 'Unfold all' })).toHaveCount(0)
  await tick(page, rules[7].statement).click()
  await tick(page, rules[2].statement).click({ modifiers: ['Shift'] })
  await expect(bar(page)).toContainText('6 selected')
  await expect(tick(page, rules[4].statement)).toBeChecked()

  // "Select all" takes only what the filters show.
  await page.keyboard.press('Escape')
  await expect(bar(page)).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Module' }).click()
  await page.getByRole('option', { name: 'Exports', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Select the 100 rules shown' }).click()
  await expect(bar(page)).toContainText('100 selected')

  // A filter that hides some of them takes them out of the selection.
  const search = page.getByRole('searchbox', { name: 'Search the rules' })
  await search.fill('WEBHOOK')
  await expect(page.getByRole('checkbox', { name: 'Select the 20 rules shown' })).toBeChecked()
  await expect(bar(page)).toContainText('20 selected')
  // It searches the evidence too.
  await search.fill('projects-input')
  await expect(page.getByText('100 of 500')).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('from arrival to a module accepted: a fold, a checkbox, a button, no scrolling', async ({
  page,
}) => {
  const { rules, ruleModules: modules } = manyRules(500)
  // No risky one, so that nothing is asked.
  const plain = rules.map((rule) => ({ ...rule, statement: rule.statement.replace(/\/\S+/, 'S3') }))
  const { api, stored } = await openDesign(page, ON, { proposals: plain, modules })
  await page.goto(RULES)
  await page.getByRole('button', { name: 'Fold all' }).click()
  await page.getByRole('checkbox', { name: 'Select the rules of Accounts' }).click()
  await expectOnTop(bar(page).getByRole('button', { name: 'Accept' }))
  await bar(page).getByRole('button', { name: 'Accept' }).click()
  await expect(page.getByText('100 requirements added.')).toBeVisible()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  expect(stored.acceptedMany).toEqual([plain.slice(200, 300).map((rule) => rule.id)])
  await expectRows(page, 4)
  // The module now at that place has the focus.
  await expect(page.getByRole('button', { name: 'Code maps (100)' })).toBeFocused()
  await expect(page.getByRole('link', { name: 'Requirements 103' })).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('two rules accepted in one request; what was left out or handled elsewhere is said', async ({
  page,
}) => {
  const { rules, ruleModules: modules } = manyRules(10, 2)
  const { api, stored } = await openDesign(page, ON, { proposals: rules, modules })
  await page.goto(RULES)
  await tick(page, rules[1].statement).click()
  await tick(page, rules[2].statement).click()
  await bar(page).getByRole('button', { name: 'Accept' }).click()
  await expect(page.getByText('2 requirements added.', { exact: true })).toBeVisible()
  expect(stored.acceptedMany).toEqual([[rules[1].id, rules[2].id]])
  await expect(bar(page)).toHaveCount(0)
  await expect(row(page, rules[3].statement)).toBeFocused()

  // One of them was handled in another window, and a code node is no longer in the map.
  api.on('POST', `${PROPOSALS}/accept`, () => {
    stored.proposals = stored.proposals.filter((item) => item.id > rules[4].id)
    return { body: { accepted: 1, missing: 1, linked: 2, leftOut: 3 } }
  })
  await tick(page, rules[3].statement).click()
  await tick(page, rules[4].statement).click()
  await bar(page).getByRole('button', { name: 'Accept' }).click()
  await expect(
    page.getByText(
      '1 requirement added. 3 links to the code left out: no longer in the newest code map. 1 rule was already accepted or deleted elsewhere.',
    ),
  ).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  expect(api.unhandled).toEqual([])
})

test('short of room: Accept is held with how many to deselect; a refusal keeps the selection', async ({
  page,
}) => {
  const { rules, ruleModules: modules } = manyRules(6, 2)
  const { api, stored } = await openDesign(page, ON, {
    proposals: rules,
    modules,
    requirements: manyRequirements(499),
  })
  await page.goto(RULES)
  await tick(page, rules[0].statement).click()
  await expect(bar(page)).toContainText('1 selected · room for 1')
  await expect(bar(page).getByRole('button', { name: 'Accept' })).toBeEnabled()
  await tick(page, rules[1].statement).click()
  await expect(bar(page)).toContainText('2 selected · room for 1: deselect 1')
  await expect(bar(page).getByRole('button', { name: 'Accept' })).toBeDisabled()
  await expect(bar(page).getByRole('button', { name: 'Delete' })).toBeEnabled()

  // Filled from another window meanwhile: nothing is accepted, the lists are read again.
  await tick(page, rules[1].statement).click()
  stored.requirements = manyRequirements(500)
  await bar(page).getByRole('button', { name: 'Accept' }).click()
  await expect(
    page.getByText('Not enough room in the project: nothing was accepted.'),
  ).toBeVisible()
  await expect(bar(page)).toContainText('1 selected · no room left: deselect 1')
  await expect(tick(page, rules[0].statement)).toBeChecked()
  await expect(page.getByRole('link', { name: 'Requirements 500' })).toBeVisible()
  // Alone, the rule cannot be accepted either, and says why.
  const sheet = await openRule(page, rules[0].statement)
  await expect(sheet.getByRole('button', { name: /^Accept/ })).toBeDisabled()
  await expect(sheet.getByText(/holds 500 requirements, its limit/)).toBeVisible()
  await expect(sheet.getByRole('button', { name: /^Accept/ })).toHaveAccessibleDescription(
    /Your model’s reading of the code.*holds 500 requirements, its limit/,
  )
  expect(api.unhandled).toEqual([])
})

test('what is to check is marked, explained in the sheet, and asked about before Accept', async ({
  page,
}) => {
  const { rules, ruleModules: modules } = manyRules(60)
  const { api, stored } = await openDesign(page, ON, { proposals: rules, modules })
  await page.goto(RULES)
  // The general warning is said once.
  await expect(page.getByText(/^Your model’s reading of the code/)).toHaveCount(1)
  const search = page.getByRole('searchbox', { name: 'Search the rules' })
  await search.fill('(25)')
  const risky = rules[24]
  await expect(view(page).getByText('To check')).toHaveCount(1)
  const sheet = await openRule(page, risky.statement)
  await expect(sheet.getByText('Contains a file path: check it before accepting.')).toBeVisible()
  await expect(sheet.getByRole('button', { name: /^Accept/ })).toHaveAccessibleDescription(
    /Your model’s reading of the code.*Contains a file path/,
  )
  await expectNoSeriousViolation(page)
  await page.keyboard.press('Escape')
  await expect(row(page, risky.statement)).toBeFocused()

  await search.fill('')
  await page.getByRole('checkbox', { name: 'Select the 60 rules shown' }).click()
  await expectNoSeriousViolation(page)
  await bar(page).getByRole('button', { name: 'Accept' }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Accept 60 rules, 2 of them to check?')
  // Escape closes the question, and keeps the selection.
  await page.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  await expect(bar(page)).toContainText('60 selected')
  expect(stored.acceptedMany).toEqual([])
  await bar(page).getByRole('button', { name: 'Accept' }).click()
  await ask.getByRole('button', { name: 'Accept' }).click()
  await expect(page.getByText('60 requirements added.')).toBeVisible()
  expect(stored.acceptedMany).toHaveLength(1)
  await expect(
    page.getByRole('heading', { name: 'Rules found in the code', exact: true }),
  ).toBeFocused()
  expect(api.unhandled).toEqual([])
})

test('without a provider the modules show their keys, and the button leads to the settings', async ({
  page,
}) => {
  const { rules, ruleModules: modules } = manyRules(4, 2)
  const { api } = await openDesign(page, ON, { proposals: rules, modules, provider: null })
  await page.goto(RULES)
  await expect(
    page.getByRole('heading', { name: 'domain:apps/api/app/projects (2)' }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'Read the code' })).toHaveAttribute(
    'href',
    '/settings',
  )
  await expect(page.getByText(/Set your LLM provider in Settings first/)).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('with the keyboard alone: filter, select, accept, and focus stays in the list', async ({
  page,
}) => {
  const { rules, ruleModules: modules } = manyRules(40, 2)
  const { api, stored } = await openDesign(page, ON, { proposals: rules, modules })
  await page.goto(RULES)
  await page.getByRole('searchbox', { name: 'Search the rules' }).focus()
  await page.keyboard.type('owner')
  const everything = page.getByRole('checkbox', { name: 'Select the 8 rules shown' })
  await expect(everything).toBeVisible()
  const pressUntil = async (target: Locator, key = 'Tab') => {
    for (let step = 0; step < 12; step++) {
      if (await target.evaluate((element) => element === document.activeElement)) return
      await page.keyboard.press(key)
    }
    await expect(target).toBeFocused()
  }
  await pressUntil(everything)
  await page.keyboard.press('Space')
  await expect(bar(page)).toContainText('8 selected')
  // Escape empties it, and leaves the focus where it was.
  await page.keyboard.press('Escape')
  await expect(bar(page)).toHaveCount(0)
  await expect(everything).toBeFocused()

  // Two of them, from the first row, then the bar: it comes before the list.
  await pressUntil(tick(page, rules[1].statement))
  await page.keyboard.press('Space')
  await pressUntil(tick(page, rules[6].statement))
  await page.keyboard.press('Space')
  await pressUntil(bar(page).getByRole('button', { name: 'Accept' }), 'Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(page.getByText('2 requirements added.')).toBeVisible()
  expect(stored.acceptedMany).toEqual([[rules[1].id, rules[6].id]])
  await expect(row(page, rules[11].statement)).toBeFocused()
  // Closing the bar with its own button does not lose the focus either.
  await tick(page, rules[16].statement).click()
  await bar(page).getByRole('button', { name: 'Clear selection' }).click()
  await expect(row(page, rules[16].statement)).toBeFocused()
  expect(api.unhandled).toEqual([])
})

for (const width of [1280, 390]) {
  test(`at ${String(width)} px the bar, the chat button, the last row and a toast keep clear`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    const { rules, ruleModules: modules } = manyRules(60)
    const { api } = await openDesign(page, [...ON, 'diagram-assistant'], {
      proposals: rules,
      modules,
      requirements: manyRequirements(470),
    })
    await page.goto(RULES)
    await page.getByRole('checkbox', { name: 'Select the 60 rules shown' }).click()
    await expect(bar(page)).toContainText('60 selected · room for 30: deselect 30')
    await page.keyboard.press('End')
    const last = row(page, rules[59].statement)
    await expect(last).toBeInViewport()
    await expectOnTop(last)
    await expectOnTop(tick(page, rules[59].statement))
    // Accept is held here, for want of room: it lets the pointer through.
    for (const name of ['Delete', 'Clear selection'])
      await expectOnTop(bar(page).getByRole('button', { name }))
    const boxOf = async (target: Locator) => {
      const box = await target.boundingBox()
      if (!box) throw new Error('not drawn')
      return box
    }
    const apart = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
      a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
    const launcher = page.locator('[data-slot=chat-widget-launcher]')
    expect(apart(await boxOf(bar(page)), await boxOf(launcher))).toBe(true)

    // A refusal keeps the bar: its message does not cover it.
    api.on('POST', `${PROPOSALS}/delete`, {
      status: 422,
      body: { error: { message: 'Refused' } },
    })
    await bar(page).getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    const toast = page.locator('[data-sonner-toast]')
    await expect(toast).toBeVisible()
    await expect(bar(page)).toBeVisible()
    expect(apart(await boxOf(bar(page)), await boxOf(toast))).toBe(true)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0)
    await expectNoSeriousViolation(page)
  })
}
