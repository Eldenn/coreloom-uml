// The Design tab's requirement links to the code and verdicts (behind `requirement-verdicts`, with
// `design-records` and `code-maps`): nothing while the flag is off; links proposed by the owner's
// model, then confirmed; a review started as a run (a job: the page only reads its state), its
// progress with what it spent and a Stop, then its verdicts; a start refused said; the review held
// while a run for rules is under way; a stale verdict judged again; and no serious accessibility
// violation on the way.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

import type { AiRun } from '../src/lib/ai-runs'
import type { RequirementCodeLink, RequirementVerdict } from '../src/lib/requirement-verdicts'
import { PROJECT_ID } from './fixtures/code-graph'
import { ruleModules, run } from './fixtures/code-rules'
import {
  estimate,
  importTimeout,
  link,
  ownerCheck,
  PROVIDER,
  requirements,
  verdict,
  webhookSecret,
} from './fixtures/requirement-verdicts'
import type { MockApi } from './support/mock-api'
import { openWorkspace } from './support/workspace'

const DESIGN_TAB = `/projects/${String(PROJECT_ID)}?tab=design`
/** Where the requirements are judged and their verdicts listed. */
const REVIEW = `${DESIGN_TAB}&list=review`
const LINKS = `/projects/${String(PROJECT_ID)}/requirement-code-links`
const VERDICTS = `/projects/${String(PROJECT_ID)}/requirement-verdicts`
const ESTIMATE = `/projects/${String(PROJECT_ID)}/requirement-reviews/estimate`
const RUNS = `/projects/${String(PROJECT_ID)}/verdict-runs`
const AI_RUNS = `/projects/${String(PROJECT_ID)}/ai-runs`
/** A run's state is read again every few seconds: what follows a change of it waits longer. */
const POLLED = { timeout: 15_000 }

/** A review's run, as `GET /projects/:id/ai-runs?kind=requirement_verdicts` lists it. */
const verdictRun = (
  status: AiRun['status'],
  done: number,
  total: number,
  outcome: AiRun['outcome'] = null,
  more: Partial<AiRun> = {},
) => run(status, done, total, outcome, { id: 92, kind: 'requirement_verdicts', ...more })
const DEPRECATED_CALLS = '/account/deprecated-calls'

const paginated = <T>(data: readonly T[]) => ({
  data,
  meta: { page: 1, perPage: 100, total: data.length, lastPage: 1 },
})

/** What the mocked API holds of the links and verdicts, changed by the screen's writes. */
interface State {
  links: RequirementCodeLink[]
  verdicts: RequirementVerdict[]
  /** The project's runs, of any kind, newest first. */
  runs?: AiRun[]
}

/** The Design tab of the workspace's project, its records and, with the flag, links and verdicts. */
async function openDesign(page: Page, flags: readonly string[], state: State): Promise<MockApi> {
  await page.addInitScript((provider) => {
    window.localStorage.setItem('llm-provider', JSON.stringify(provider))
  }, PROVIDER)
  const api = await openWorkspace(page, { flags: ['design-records', ...flags] })
  api
    .on('GET', `/projects/${String(PROJECT_ID)}/requirements`, { body: paginated(requirements) })
    .on('GET', `/projects/${String(PROJECT_ID)}/decisions`, { body: paginated([]) })
    .on('GET', `/projects/${String(PROJECT_ID)}/design-review`, {
      body: { findings: [], modelFindings: [] },
    })
    .on('GET', LINKS, () => ({ body: { codeMapId: 41, links: state.links } }))
    .on('GET', VERDICTS, () => ({ body: { verdicts: state.verdicts } }))
    .on('GET', ESTIMATE, { body: estimate })
    .on('GET', DEPRECATED_CALLS, { body: { calls: [] } })
    .on('GET', AI_RUNS, (url) => ({
      body: {
        data: (state.runs ?? []).filter((item) => item.kind === url.searchParams.get('kind')),
      },
    }))
  return api
}

/** Opens a requirement's sheet, which holds its code links, by its statement. */
async function openRequirement(page: Page, statement: string) {
  await page.getByRole('button', { name: statement, exact: true }).click()
  const sheet = page.getByRole('dialog', { name: statement })
  await expect(sheet).toBeVisible()
  return sheet
}

/** Opens the settings of a review; its button is held while a run is under way. */
const judge = (page: Page) => page.getByRole('button', { name: 'Judge the requirements' })
async function openSettings(page: Page) {
  await judge(page).click()
  const settings = page.getByRole('dialog', { name: 'Judge the requirements' })
  await expect(settings).toBeVisible()
  return settings
}

async function expectNoSeriousViolation(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(
    axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical'),
  ).toEqual([])
}

test('with requirement-verdicts off, nothing of links or verdicts is shown or read', async ({
  page,
}) => {
  const api = await openDesign(page, [], { links: [], verdicts: [] })
  await page.goto(DESIGN_TAB)
  await expect(page.getByText(requirements[0].statement)).toBeVisible()
  const sheet = await openRequirement(page, requirements[0].statement)
  await expect(sheet.getByRole('button', { name: /^Edit/ })).toBeVisible()
  await expect(sheet.getByText(/code links/i)).toHaveCount(0)
  await page.goto(REVIEW)
  await expect(page.getByText('Nothing to report.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Judge the requirements' })).toHaveCount(0)
  await expect(page.getByText('Verdicts to handle')).toHaveCount(0)
  expect(
    api.calls.filter((call) =>
      /requirement-(code-links|verdicts|reviews)|verdict-runs|ai-runs|deprecated-calls/.test(call),
    ),
  ).toEqual([])
})

test('tells the owner their CI still calls check --conformance, only once it did', async ({
  page,
}) => {
  const state: State = { links: [], verdicts: [] }
  const quiet = await openDesign(page, ['requirement-verdicts'], state)
  await page.goto(DESIGN_TAB)
  await expect(page.getByText(requirements[0].statement)).toBeVisible()
  await expect.poll(() => quiet.calls.includes(`GET ${DEPRECATED_CALLS}`)).toBe(true)
  await expect(page.getByText('Diagram conformance is going away')).toHaveCount(0)

  quiet.on('GET', DEPRECATED_CALLS, {
    body: {
      calls: [{ surface: 'conformance_route', calls: 3, lastCalledAt: '2026-12-19T08:30:00.000Z' }],
    },
  })
  await page.reload()
  const notice = page.getByRole('alert').filter({ hasText: 'Diagram conformance is going away' })
  await expect(notice).toBeVisible()
  await expect(notice).toContainText(
    'Your CI still calls check --conformance (last call Dec 19, 2026). Switch to coreloom-uml check --requirements.',
  )
  await expect(notice).not.toContainText('coding agents')
  await expectNoSeriousViolation(page)
  expect(quiet.unhandled).toEqual([])
})

test('links proposed by the owner’s model are shown, then confirmed', async ({ page }) => {
  const state: State = {
    links: [
      link(1, 11, ownerCheck, 'confirmed'),
      link(2, 11, 'apps/api/app/projects/old-check.ts#check', 'confirmed', { orphaned: true }),
    ],
    verdicts: [],
  }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  let proposalBody: unknown = null
  api
    .on('POST', '/requirements/12/code-links/proposals', (_url, request) => {
      proposalBody = request.postDataJSON()
      state.links = [...state.links, link(3, 12, importTimeout, 'proposed')]
      return {
        body: {
          codeMapId: 41,
          links: state.links.filter((item) => item.requirementId === 12),
          proposed: 1,
          dropped: 0,
          omitted: 0,
          candidates: 40,
        },
      }
    })
    .on('PATCH', '/requirement-code-links/3', (_url, request) => {
      const { state: next } = request.postDataJSON() as { state: 'confirmed' | 'dismissed' }
      state.links = state.links.map((item) => (item.id === 3 ? { ...item, state: next } : item))
      return { body: { link: state.links.find((item) => item.id === 3) } }
    })
  await page.goto(DESIGN_TAB)

  // The orphaned link says so in words, not by its colour alone.
  const first = await openRequirement(page, requirements[0].statement)
  await expect(first.getByText('Code links: 2 confirmed, 0 to review')).toBeVisible()
  const firstLinks = first.getByRole('list', {
    name: `Code links of “${requirements[0].statement}”`,
  })
  await expect(firstLinks.getByText('Orphaned: not in the newest code map')).toBeVisible()
  await expect(firstLinks.getByText('assertOwner')).toBeVisible()

  await page.keyboard.press('Escape')
  const second = await openRequirement(page, requirements[1].statement)
  await second.getByRole('button', { name: 'Propose links' }).click()
  await expect(page.getByText('Your model proposed 1 link: confirm or dismiss it.')).toBeVisible()
  expect(proposalBody).toEqual({ provider: PROVIDER })
  const secondLinks = second.getByRole('list', {
    name: `Code links of “${requirements[1].statement}”`,
  })
  await expect(secondLinks.getByText('Proposed', { exact: true })).toBeVisible()

  await expectNoSeriousViolation(page)

  await secondLinks.getByRole('button', { name: 'Confirm the link to process' }).click()
  await expect(secondLinks.getByText('Confirmed', { exact: true })).toBeVisible()
  await expect(secondLinks.getByText('Proposed', { exact: true })).toHaveCount(0)
  expect(api.unhandled).toEqual([])
})

test('starting a review shows its progress, then the verdicts', async ({ page }) => {
  const state: State = {
    links: [
      link(1, 11, ownerCheck, 'confirmed'),
      link(3, 12, importTimeout, 'confirmed'),
      link(4, 13, webhookSecret, 'confirmed'),
    ],
    verdicts: [],
  }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  const started: unknown[] = []
  const cancelled: number[] = []
  api
    .on('POST', RUNS, (_url, request) => {
      started.push(request.postDataJSON())
      state.runs = [verdictRun('queued', 0, 3)]
      return { status: 201, body: state.runs[0] }
    })
    .on('POST', /^\/ai-runs\/\d+\/cancel$/, (url) => {
      cancelled.push(Number(url.pathname.split('/').at(-2)))
      state.runs = (state.runs ?? []).map((item) => ({ ...item, cancelRequested: true }))
      return { status: 204, body: null }
    })
  await page.goto(REVIEW)

  // Before launch: the most it may cost, the cap, who pays, and that it runs in the background.
  const settings = await openSettings(page)
  await expect(settings.getByText('$0.45 (126,000 tokens)')).toBeVisible()
  await expect(settings.getByLabel('Cap')).toHaveValue(/5\.00/)
  await expect(
    settings.getByText('This cap covers every requirement to judge, at worst.'),
  ).toBeVisible()
  await expect(
    settings.getByText(
      /on your own key or subscription\. A subscription is priced as its provider’s key/,
    ),
  ).toBeVisible()
  await expect(
    settings.getByText(/in the background: you can leave this page and come back/),
  ).toBeVisible()
  // Nothing is up to date: there is nothing to judge again.
  await expect(settings.getByRole('checkbox')).toHaveCount(0)
  await expectNoSeriousViolation(page)

  // One request starts the run: no requirement is named, the API judges those the estimate counts.
  await settings.getByRole('button', { name: 'Start review' }).click()
  await expect(settings).toHaveCount(0)
  const progress = page.getByRole('region', { name: 'Requirements judged' })
  await expect(progress.getByText('Waiting to start…')).toBeVisible()
  expect(started).toEqual([{ provider: PROVIDER, capUsd: 5, locale: 'en' }])
  await expect(judge(page)).toBeDisabled()
  await expect(page.getByRole('heading', { name: 'Review', exact: true })).toBeFocused()
  await expect(progress.getByText('Cap: $5.00')).toBeVisible()

  // The job judges: each verdict shows as soon as it is stored, with what the run spent so far. One
  // that is met asks for nothing: the requirement says it, not this list.
  const toHandle = page.getByRole('region', { name: 'Verdicts to handle' })
  state.verdicts = [verdict(111, 11, 'met'), verdict(113, 13, 'undecidable')]
  state.runs = [verdictRun('running', 2, 3, null, { spentUsd: 0.12 })]
  await expect(progress.getByText('Requirements judged: 2 of 3')).toBeVisible(POLLED)
  await expect(progress.getByText('$0.12 spent of $5.00')).toBeVisible()
  await expect(toHandle.getByText('Cannot tell')).toBeVisible()
  await expect(toHandle.getByRole('listitem')).toHaveCount(1)
  await expectNoSeriousViolation(page)

  await progress.getByRole('button', { name: 'Stop' }).click()
  await expect(progress.getByText('Stopping after the call under way…')).toBeVisible(POLLED)
  expect(cancelled).toEqual([92])

  // The run ends at its cap: said in words, and the verdicts it stored are listed.
  state.verdicts = [
    verdict(111, 11, 'met'),
    verdict(112, 12, 'partial', { missing: ['No timeout on the clone step.'] }),
  ]
  state.runs = [verdictRun('done', 2, 3, 'cap_reached', { spentUsd: 4.9 })]
  await expect(
    progress.getByText(
      'The cap is reached: the run stopped before a call that could pass it. Start again with a higher cap for the rest.',
    ),
  ).toBeVisible(POLLED)
  await expect(
    progress.getByText('Requirements judged: 2 of 3 · $4.90 spent of $5.00'),
  ).toBeVisible()
  await expect(judge(page)).toBeEnabled()

  // The sheet of a verdict holds what is missing, its evidence, and that it is an opinion.
  await expect(toHandle.getByText('Partly met')).toBeVisible()
  const sheet = await openRequirement(page, requirements[1].statement)
  await expect(sheet.getByText('No timeout on the clone step.', { exact: false })).toBeVisible()
  await expect(sheet.getByText(/^Your model’s opinion, from the source it read\./)).toHaveCount(1)
  await expect(
    sheet.getByRole('link', {
      name: /apps\/api\/app\/shared\/authorization\/assert-owner\.ts:4-18/,
    }),
  ).toHaveAttribute('href', /#L4-L18$/)
  await expectNoSeriousViolation(page)
  await page.keyboard.press('Escape')
  await expect(page.getByText(/session/i)).toHaveCount(0)

  // The requirement met says so where it is listed.
  await page.goto(DESIGN_TAB)
  await expect(page.getByText('Met', { exact: true })).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('a review found running after a reload shows where it stands', async ({ page }) => {
  const state: State = {
    links: [link(1, 11, ownerCheck, 'confirmed')],
    verdicts: [verdict(111, 11, 'met')],
    runs: [
      verdictRun('running', 1, 3, null, {
        capUsd: null,
        capTokens: 2_000_000,
        tokens: { input: 30_000, cachedInput: 0, cacheWrite: 0, output: 800 },
      }),
    ],
  }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  await page.goto(REVIEW)
  const panel = page.getByRole('region', { name: 'Requirements judged' })
  await expect(panel.getByText('Requirements judged: 1 of 3')).toBeVisible()
  // A provider with no price table: what the run spent is counted in tokens.
  await expect(panel.getByText('30,800 of 2,000,000 tokens')).toBeVisible()
  await expect(judge(page)).toBeDisabled()
  await expect(panel.getByRole('button', { name: 'Stop' })).toBeEnabled()
  expect(api.unhandled).toEqual([])
})

test('a rules run in progress disables the review start', async ({ page }) => {
  const state: State = {
    links: [link(1, 11, ownerCheck, 'confirmed')],
    verdicts: [],
    runs: [run('running', 0, 2)],
  }
  const api = await openDesign(page, ['requirement-verdicts', 'code-graph'], state)
  api
    .on('GET', `/projects/${String(PROJECT_ID)}/requirement-reviews/rule-modules`, {
      body: ruleModules,
    })
    .on('GET', `/projects/${String(PROJECT_ID)}/code-rule-proposals`, { body: { data: [] } })
  await page.goto(REVIEW)
  await expect(judge(page)).toBeDisabled()
  await expect(
    page.getByText('A search for rules in the code is running: wait for it to end, or stop it.'),
  ).toBeVisible()
  // The rules run is not the review's: the Review view shows no progress of its own.
  await expect(page.getByText(/Requirements judged:/)).toHaveCount(0)
  state.runs = [run('done', 2, 2)]
  await expect(judge(page)).toBeEnabled(POLLED)
  expect(api.calls.filter((call) => call.includes('verdict-runs'))).toEqual([])
  expect(api.unhandled).toEqual([])
})

test('a start refused says why and is not retried', async ({ page }) => {
  const state: State = { links: [link(1, 11, ownerCheck, 'confirmed')], verdicts: [] }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  let starts = 0
  api.on('POST', RUNS, () => {
    starts += 1
    return {
      status: 422,
      body: {
        error: { message: 'The cap is below one verdict', code: 'cap_below_call' },
      },
    }
  })
  await page.goto(REVIEW)
  const panel = await openSettings(page)
  const start = panel.getByRole('button', { name: 'Start review' })
  await start.click()
  await expect(panel.getByText('The cap is below what one verdict may cost.')).toBeVisible()
  await expect(panel.getByText('Raise the cap to at least $0.50.')).toBeVisible()
  await expect(start).toBeEnabled()
  expect(starts).toBe(1)

  api.on('POST', RUNS, {
    status: 409,
    body: { error: { message: 'A run is in progress', code: 'run_in_progress' } },
  })
  await start.click()
  await expect(
    panel.getByText('A run of this project is waiting or running: wait for it, or stop it.'),
  ).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('requirements with nothing to read are said not to be judged, and why', async ({ page }) => {
  const state: State = {
    links: [
      link(1, 11, ownerCheck, 'confirmed'),
      link(4, 13, 'apps/api/app/webhooks/', 'confirmed'),
    ],
    verdicts: [],
  }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  api.on('GET', ESTIMATE, {
    body: { ...estimate, requirementIds: [11], unreadableRequirementIds: [13] },
  })
  await page.goto(REVIEW)
  const unreadable = page.getByRole('region', { name: 'Verdicts to handle' })
  await unreadable.getByRole('button', { name: 'Not judged 1' }).click()
  await expect(unreadable.getByText(requirements[2].statement)).toBeVisible()
  await expect(unreadable.getByText(/a verdict reads files/)).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('a stale verdict shows its badge, and judging it again starts a run on it alone', async ({
  page,
}) => {
  const state: State = {
    links: [link(1, 11, ownerCheck, 'confirmed')],
    verdicts: [verdict(201, 11, 'not_met', { stale: true, comment: 'No check before the write.' })],
  }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  let body: unknown = null
  api.on('POST', RUNS, (_url, request) => {
    body = request.postDataJSON()
    state.runs = [verdictRun('queued', 0, 1)]
    return { status: 201, body: state.runs[0] }
  })
  await page.goto(REVIEW)
  const panel = page.getByRole('region', { name: 'Verdicts to handle' })
  await expect(panel.getByText('Stale', { exact: true })).toBeVisible()
  await expect(panel.getByText('Not met')).toBeVisible()
  const again = panel.getByRole('button', {
    name: `Judge “${requirements[0].statement}” again`,
  })
  await expect(again).toBeEnabled()
  await again.click()
  await expect(page.getByText('Waiting to start…')).toBeVisible()
  expect(body).toEqual({ requirementIds: [11], provider: PROVIDER, capUsd: 5, locale: 'en' })
  await expect(again).toBeDisabled()
  expect(api.unhandled).toEqual([])
})

test('a link dismissed reads the verdicts again: the one that relied on it is stale', async ({
  page,
}) => {
  const state: State = {
    links: [link(1, 11, ownerCheck, 'confirmed')],
    verdicts: [verdict(201, 11, 'met')],
  }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  api.on('PATCH', '/requirement-code-links/1', () => {
    state.links = [link(1, 11, ownerCheck, 'dismissed')]
    state.verdicts = [verdict(201, 11, 'met', { stale: true })]
    return { body: { link: state.links[0] } }
  })
  await page.goto(DESIGN_TAB)
  const sheet = await openRequirement(page, requirements[0].statement)
  await sheet.getByRole('button', { name: 'Dismiss the link to assertOwner' }).click()
  await expect(sheet.getByText('The code or the requirement changed since.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('link', { name: 'Review 1' })).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('“Judge again” says why it is held while the estimate is read, and once it failed', async ({
  page,
}) => {
  const state: State = {
    links: [link(1, 11, ownerCheck, 'confirmed')],
    verdicts: [verdict(201, 11, 'met', { stale: true })],
  }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  api.on('GET', ESTIMATE, async () => {
    await held
    return { status: 422, body: { error: { message: 'Refused' } } }
  })
  await page.goto(REVIEW)
  const panel = page.getByRole('region', { name: 'Verdicts to handle' })
  const again = panel.getByRole('button', { name: /^Judge .* again$/ })
  await expect(again).toBeDisabled()
  await expect(again).toHaveAccessibleDescription('Checking whether it can be judged…')
  release()
  const failed = 'Could not check whether it can be judged.'
  await expect(again).toHaveAccessibleDescription(failed)
  await expect(panel.getByText(failed)).toBeVisible()
  await expectNoSeriousViolation(page)

  // The sheet ties the reason to its button too, and has a retry of its own.
  const sheet = await openRequirement(page, requirements[0].statement)
  await expect(sheet.getByRole('button', { name: /^Judge .* again$/ })).toHaveAccessibleDescription(
    failed,
  )
  await expect(sheet.getByRole('alert').getByRole('button', { name: 'Retry' })).toBeVisible()
  await expectNoSeriousViolation(page)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  api.on('GET', ESTIMATE, { body: estimate })
  await page.getByRole('alert').getByRole('button', { name: 'Retry' }).click()
  await expect(again).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)

  api.on('GET', ESTIMATE, { body: { ...estimate, requirementIds: [] } })
  await page.reload()
  await expect(again).toHaveAccessibleDescription('Confirm a code link first.')
  expect(api.unhandled).toEqual([])
})

test('the code links of a requirement say when they load, and when they failed, with a retry', async ({
  page,
}) => {
  const state: State = { links: [link(1, 11, ownerCheck, 'confirmed')], verdicts: [] }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  api.on('GET', LINKS, async () => {
    await held
    return { status: 422, body: { error: { message: 'Refused' } } }
  })
  await page.goto(DESIGN_TAB)
  const sheet = await openRequirement(page, requirements[0].statement)
  await expect(sheet.getByRole('status', { name: 'Loading' })).toBeVisible()
  release()
  const alert = sheet.getByRole('alert')
  await expect(alert).toContainText('The code links could not be loaded.')
  await expectNoSeriousViolation(page)
  api.on('GET', LINKS, { body: { codeMapId: 41, links: state.links } })
  await alert.getByRole('button', { name: 'Retry' }).click()
  await expect(sheet.getByText('assertOwner')).toBeVisible()
  await expect(sheet.getByRole('alert')).toHaveCount(0)
  expect(api.unhandled).toEqual([])
})

test('the settings say what is up to date, and judging all again is a choice', async ({ page }) => {
  const state: State = {
    links: [link(1, 11, ownerCheck, 'confirmed')],
    verdicts: [verdict(111, 11, 'met'), verdict(112, 12, 'met')],
  }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  let pending = [13]
  const started: unknown[] = []
  api
    .on('GET', ESTIMATE, (url) => ({
      body:
        url.searchParams.get('scope') === 'all'
          ? estimate
          : {
              ...estimate,
              requirementIds: pending,
              upToDate: 3 - pending.length,
              totalUsd: 0.15,
              totalTokens: 42_000,
            },
    }))
    .on('POST', RUNS, (_url, request) => {
      started.push(request.postDataJSON())
      state.runs = [verdictRun('queued', 0, 3)]
      return { status: 201, body: state.runs[0] }
    })
  await page.goto(REVIEW)
  let settings = await openSettings(page)
  await expect(settings.getByText('2 requirements are up to date: not judged again.')).toBeVisible()
  const total = settings.locator('dl')
  await expect(total).toContainText('At most in all$0.15')
  await settings.getByRole('checkbox', { name: /^Judge all again/ }).click()
  await expect(total).toContainText('At most in all$0.45')
  await page.keyboard.press('Escape')
  await expect(judge(page)).toBeFocused()

  // Nothing pending: it says so, and only offers to judge all again.
  pending = []
  await page.reload()
  settings = await openSettings(page)
  await expect(
    settings.getByText('Every requirement that can be judged has an up-to-date verdict.'),
  ).toBeVisible()
  await expect(settings.getByText(/has a confirmed code link yet/)).toHaveCount(0)
  await expect(settings.getByLabel('Cap')).toHaveCount(0)
  const start = settings.getByRole('button', { name: 'Start review' })
  await expect(start).toBeDisabled()
  await expectNoSeriousViolation(page)
  await settings.getByRole('checkbox', { name: /^Judge all again/ }).click()
  await expect(total).toContainText('At most in all$0.45')
  await start.click()
  await expect(settings).toHaveCount(0)
  expect(started).toEqual([{ provider: PROVIDER, scope: 'all', capUsd: 5, locale: 'en' }])
  expect(api.unhandled).toEqual([])
})

test('a stale verdict is judged again from the requirement’s sheet too', async ({ page }) => {
  const state: State = {
    links: [link(1, 11, ownerCheck, 'confirmed')],
    verdicts: [verdict(201, 11, 'met', { stale: true }), verdict(202, 12, 'met')],
  }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  let body: unknown = null
  api.on('POST', RUNS, (_url, request) => {
    body = request.postDataJSON()
    state.runs = [verdictRun('queued', 0, 1)]
    return { status: 201, body: state.runs[0] }
  })
  await page.goto(DESIGN_TAB)
  // Current: nothing to ask again.
  const current = await openRequirement(page, requirements[1].statement)
  await expect(current.getByText('Met', { exact: true })).toBeVisible()
  await expect(current.getByRole('button', { name: /^Judge/ })).toHaveCount(0)
  await page.keyboard.press('Escape')

  const sheet = await openRequirement(page, requirements[0].statement)
  const again = sheet.getByRole('button', { name: `Judge “${requirements[0].statement}” again` })
  await again.click()
  await expect(sheet.getByText('A run of this project is waiting or running')).toBeVisible()
  expect(body).toEqual({ requirementIds: [11], provider: PROVIDER, capUsd: 5, locale: 'en' })
  await expect(again).toBeDisabled()
  expect(api.unhandled).toEqual([])
})
