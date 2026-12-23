// The Design tab's rules found in the code (behind `requirement-verdicts`, `design-records`,
// `code-maps` and `code-graph`): nothing while a flag is off; a run started on the modules picked
// (a job: the page only reads its state), its progress with a Stop, then the stored proposals,
// each accepted or deleted through the API; the same after a reload; a start refused said; the
// verdicts' review held while a run is under way; and no serious accessibility violation.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

import type { AiRun } from '../src/lib/ai-runs'
import type { RuleProposal } from '../src/lib/code-rule-passes'
import type { Requirement } from '../src/lib/design-records'
import { PROJECT_ID } from './fixtures/code-graph'
import {
  nameRule,
  olderRule,
  ownerRule,
  PROJECTS_MODULE,
  ruleModules,
  run,
  WEBHOOKS_MODULE,
} from './fixtures/code-rules'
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

const paginated = <T>(data: readonly T[]) => ({
  data,
  meta: { page: 1, perPage: 100, total: data.length, lastPage: 1 },
})

/** What the mocked API holds of the project's runs and stored proposals. */
interface Stored {
  runs: AiRun[]
  proposals: RuleProposal[]
  requirements: Requirement[]
  started: unknown[]
  cancelled: number[]
  accepted: number[]
  deleted: (number | 'all')[]
}

/** The Design tab with `flags`, its records, the runs and the proposals the API holds. */
async function openDesign(
  page: Page,
  flags: readonly string[],
  held: Partial<Pick<Stored, 'runs' | 'proposals'>> = {},
): Promise<{ api: MockApi; stored: Stored }> {
  await page.addInitScript((provider) => {
    window.localStorage.setItem('llm-provider', JSON.stringify(provider))
  }, PROVIDER)
  const api = await openWorkspace(page, { flags: ['design-records', ...flags] })
  const stored: Stored = {
    runs: held.runs ?? [],
    proposals: held.proposals ?? [],
    requirements: [...requirements],
    started: [],
    cancelled: [],
    accepted: [],
    deleted: [],
  }
  api
    .on('GET', REQUIREMENTS, () => ({ body: paginated(stored.requirements) }))
    .on('GET', `${PROJECT}/decisions`, { body: paginated([]) })
    .on('GET', `${PROJECT}/design-review`, { body: { findings: [], modelFindings: [] } })
    .on('GET', `${PROJECT}/requirement-code-links`, { body: { codeMapId: 41, links: [] } })
    .on('GET', `${PROJECT}/requirement-verdicts`, { body: { verdicts: [] } })
    .on('GET', '/account/deprecated-calls', { body: { calls: [] } })
    .on('GET', `${PROJECT}/requirement-reviews/estimate`, { body: estimate })
    .on('GET', `${PROJECT}/requirement-reviews/rule-modules`, { body: ruleModules })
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
    .on('DELETE', PROPOSALS, () => {
      stored.deleted.push('all')
      stored.proposals = []
      return { status: 204, body: null }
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
      stored.requirements.push({
        id: 21,
        projectId: PROJECT_ID,
        statement: proposal.statement,
        category: proposal.category,
        priority: proposal.priority,
        measure: null,
        createdAt: '2026-12-20T09:00:00.000Z',
        updatedAt: '2026-12-20T09:00:00.000Z',
      })
      return {
        status: 201,
        body: { requirementId: 21, linked: proposal.codeKeys.length, leftOut: 0 },
      }
    })
  return { api, stored }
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
  const panel = page.getByRole('region', { name: 'Rules found in the code' })

  // Before a run: the modules with something to read, all picked, what they may cost, the cap.
  await expect(panel.getByRole('checkbox', { name: 'Projects' })).toBeChecked()
  await expect(panel.getByRole('checkbox', { name: 'Webhooks' })).toBeChecked()
  await expect(panel.getByRole('checkbox', { name: 'Health' })).toHaveCount(0)
  await expect(panel.getByText(/1 module has no validator, guard, route or job/)).toBeVisible()
  await expect(panel.getByText('$0.30 (84,000 tokens)')).toBeVisible()
  await expect(panel.getByText('$0.60 (168,000 tokens)')).toBeVisible()
  await expect(panel.getByText('This cap covers every module picked, at worst.')).toBeVisible()
  await expect(panel.getByLabel('Cap')).toHaveValue(/5\.00/)
  // No session on screen any more.
  await expect(panel.getByText(/session/i)).toHaveCount(0)
  await expectNoSeriousViolation(page)

  await panel.getByRole('button', { name: 'Find rules in the code' }).click()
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
  // Queued, then running: the picker is held, the progress shows with a Stop.
  await expect(panel.getByText('Waiting to start…')).toBeVisible()
  await expect(panel.getByRole('checkbox', { name: 'Projects' })).toBeDisabled()
  await expect(panel.getByRole('button', { name: 'Find rules in the code' })).toBeDisabled()
  stored.runs = [run('running', 1, 2)]
  stored.proposals = [nameRule, ownerRule]
  await expect(panel.getByText('Modules read: 1 of 2')).toBeVisible(POLLED)
  // What a module found shows as soon as it is stored.
  await expect(panel.getByText(nameRule.statement)).toBeVisible()
  await expectNoSeriousViolation(page)

  await panel.getByRole('button', { name: 'Stop' }).click()
  await expect.poll(() => stored.cancelled).toEqual([91])
  await expect(panel.getByText('Stopping after the call under way…')).toBeVisible()
  stored.runs = [run('cancelled', 1, 2)]
  await expect(panel.getByText('You stopped this run.', { exact: false })).toBeVisible(POLLED)
  await expect(panel.getByRole('button', { name: 'Stop' })).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Find rules in the code' })).toBeEnabled()

  // The proposals, grouped by module, each with its evidence on GitHub; they are kept.
  await expect(panel.getByRole('heading', { name: 'Projects (2)' })).toBeVisible()
  await expect(panel.getByText(/kept until you accept or delete them/)).toBeVisible()
  await expect(panel.getByText(/live in this page only/)).toHaveCount(0)
  await expect(
    panel.getByRole('button', { name: `Accept “${nameRule.statement}”` }),
  ).toHaveAccessibleDescription(/Accepted, it becomes a requirement your coding agents read/)
  await expect(
    panel.getByRole('link', { name: 'apps/api/app/projects/validators/projects-input.ts:8-12' }),
  ).toHaveAttribute('href', /#L8-L12$/)
  await expectNoSeriousViolation(page)

  // Not a requirement until accepted: then created by the API, and listed with the requirements.
  const views = page.getByRole('navigation', { name: 'Views of the design' })
  const requirementsList = page.getByRole('list', { name: 'Requirements', exact: true })
  await views.getByRole('link', { name: 'Requirements 3' }).click()
  await expect(requirementsList.getByText(requirements[0].statement)).toBeVisible()
  await expect(requirementsList.getByText(nameRule.statement)).toHaveCount(0)
  await views.getByRole('link', { name: 'Rules to sort 2' }).click()
  await panel.getByRole('button', { name: `Accept “${nameRule.statement}”` }).click()
  await expect(page.getByText('Requirement added.')).toBeVisible()
  expect(stored.accepted).toEqual([nameRule.id])
  await expect(panel.getByText(nameRule.statement)).toHaveCount(0)
  await expect(panel.getByText(ownerRule.statement)).toBeVisible()
  await views.getByRole('link', { name: 'Requirements 4' }).click()
  await expect(requirementsList.getByText(nameRule.statement)).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('a proposal deleted disappears; delete all asks first', async ({ page }) => {
  const { api, stored } = await openDesign(page, ON, {
    proposals: [nameRule, ownerRule, olderRule],
  })
  await page.goto(RULES)
  const panel = page.getByRole('region', { name: 'Rules found in the code' })
  await expect(panel.getByRole('heading', { name: 'Proposed rules (3)' })).toBeVisible()

  await panel.getByRole('button', { name: `Delete “${ownerRule.statement}”` }).click()
  await expect(panel.getByText(ownerRule.statement)).toHaveCount(0)
  expect(stored.deleted).toEqual([ownerRule.id])
  await expect(panel.getByText(nameRule.statement)).toBeVisible()

  // Delete all asks first: nothing is deleted until confirmed.
  await panel.getByRole('button', { name: 'Delete all' }).click()
  await expect(page.getByText('Delete the 2 proposed rules?')).toBeVisible()
  await expectNoSeriousViolation(page)
  expect(stored.deleted).toEqual([ownerRule.id])
  await expect(panel.getByText(nameRule.statement)).toBeVisible()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(panel.getByText(nameRule.statement)).toHaveCount(0)
  await expect(panel.getByText(olderRule.statement)).toHaveCount(0)
  expect(stored.deleted).toEqual([ownerRule.id, 'all'])
  expect(stored.requirements).toHaveLength(requirements.length)
  expect(api.unhandled).toEqual([])
})

test('reloading the page keeps the proposals', async ({ page }) => {
  const { api } = await openDesign(page, ON, {
    runs: [run('done', 1, 2, 'cap_reached')],
    proposals: [nameRule, olderRule],
  })
  await page.goto(RULES)
  const panel = page.getByRole('region', { name: 'Rules found in the code' })
  for (const _visit of [1, 2]) {
    // The last run's state, with why it ended as it did.
    await expect(panel.getByText('Modules read: 1 of 2')).toBeVisible()
    await expect(panel.getByText(/^The cap is reached/)).toBeVisible()
    await expect(panel.getByText(nameRule.statement)).toBeVisible()
    await expect(panel.getByRole('heading', { name: 'Webhooks (1)' })).toBeVisible()
    await page.reload()
  }
  // A proposal read at an older commit than the newest map's says so; the others do not.
  await expect(panel.getByText(/older commit than the newest code map/)).toHaveCount(1)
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
  const panel = page.getByRole('region', { name: 'Rules found in the code' })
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
  const rules = page.getByRole('region', { name: 'Rules found in the code' })
  const verdicts = page.getByRole('region', { name: 'Requirements in the code' })
  const startReview = verdicts.getByRole('button', { name: 'Start review' })
  await expect(startReview).toBeDisabled()
  await expect(verdicts.getByText(/A search for rules in the code is running/)).toBeVisible()
  stored.runs = [run('done', 2, 2)]
  await expect(startReview).toBeEnabled(POLLED)

  // A review waits or runs: the search cannot start, and says why.
  stored.runs = [run('running', 1, 3, null, { id: 92, kind: 'requirement_verdicts' })]
  await page.goto(RULES)
  const startSearch = rules.getByRole('button', { name: 'Find rules in the code' })
  await expect(startSearch).toBeDisabled()
  await expect(
    rules.getByText('A review of the requirements is running: wait for it to end, or stop it.'),
  ).toBeVisible()
  stored.runs = [run('done', 3, 3, null, { id: 92, kind: 'requirement_verdicts' })]
  await expect(startSearch).toBeEnabled(POLLED)
  expect(api.unhandled).toEqual([])
})
