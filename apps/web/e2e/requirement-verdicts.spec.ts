// The Design tab's requirement links to the code and verdicts (behind `requirement-verdicts`, with
// `design-records` and `code-maps`): nothing while the flag is off; links proposed by the owner's
// model, then confirmed; a review run from the browser, one requirement after the other, stopped by
// the cap; a stale verdict offered again; and no serious accessibility violation on the way.
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, type Request, test } from '@playwright/test'

import type { RequirementCodeLink, RequirementVerdict } from '../src/lib/requirement-verdicts'
import { PROJECT_ID } from './fixtures/code-graph'
import {
  estimate,
  importTimeout,
  link,
  ownerCheck,
  PROVIDER,
  requirements,
  review,
  verdict,
  webhookSecret,
} from './fixtures/requirement-verdicts'
import type { MockApi } from './support/mock-api'
import { openWorkspace } from './support/workspace'

const DESIGN_TAB = `/projects/${String(PROJECT_ID)}?tab=design`
const LINKS = `/projects/${String(PROJECT_ID)}/requirement-code-links`
const VERDICTS = `/projects/${String(PROJECT_ID)}/requirement-verdicts`
const ESTIMATE = `/projects/${String(PROJECT_ID)}/requirement-reviews/estimate`
const REVIEWS = `/projects/${String(PROJECT_ID)}/requirement-reviews`
const DEPRECATED_CALLS = '/account/deprecated-calls'

const paginated = <T>(data: readonly T[]) => ({
  data,
  meta: { page: 1, perPage: 100, total: data.length, lastPage: 1 },
})

/** What the mocked API holds of the links and verdicts, changed by the screen's writes. */
interface State {
  links: RequirementCodeLink[]
  verdicts: RequirementVerdict[]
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
  return api
}

/** The disclosure of a requirement's code links, by the requirement's statement. */
function linksButton(page: Page, statement: string) {
  return page.getByRole('button', { name: new RegExp(`Code links of “${statement}”`) })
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
  await expect(page.getByText('Requirements in the code')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Code links/ })).toHaveCount(0)
  expect(
    api.calls.filter((call) =>
      /requirement-(code-links|verdicts|reviews)|deprecated-calls/.test(call),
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
  await linksButton(page, requirements[0].statement).click()
  const firstLinks = page.getByRole('list', {
    name: `Code links of “${requirements[0].statement}”`,
  })
  await expect(firstLinks.getByText('Orphaned: not in the newest code map')).toBeVisible()
  await expect(firstLinks.getByText('assertOwner')).toBeVisible()

  await linksButton(page, requirements[1].statement).click()
  await page.getByRole('button', { name: 'Propose links' }).nth(1).click()
  await expect(page.getByText('Your model proposed 1 link: confirm or dismiss it.')).toBeVisible()
  expect(proposalBody).toEqual({ provider: PROVIDER })
  const secondLinks = page.getByRole('list', {
    name: `Code links of “${requirements[1].statement}”`,
  })
  await expect(secondLinks.getByText('Proposed', { exact: true })).toBeVisible()

  await expectNoSeriousViolation(page)

  await secondLinks.getByRole('button', { name: 'Confirm the link to process' }).click()
  await expect(secondLinks.getByText('Confirmed', { exact: true })).toBeVisible()
  await expect(secondLinks.getByText('Proposed', { exact: true })).toHaveCount(0)
  expect(api.unhandled).toEqual([])
})

test('a review judges each requirement in turn and stops at the cap', async ({ page }) => {
  const state: State = {
    links: [
      link(1, 11, ownerCheck, 'confirmed'),
      link(3, 12, importTimeout, 'confirmed'),
      link(4, 13, webhookSecret, 'confirmed'),
    ],
    verdicts: [],
  }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  const judged: number[] = []
  const providers: unknown[] = []
  let openBody: unknown = null
  let ended = false
  api
    .on('POST', REVIEWS, (_url, request) => {
      openBody = request.postDataJSON()
      return { status: 201, body: { review: review(0, 0) } }
    })
    .on('POST', '/requirement-reviews/77/verdicts', (_url, request) => {
      const { requirementId, provider } = request.postDataJSON() as {
        requirementId: number
        provider: unknown
      }
      judged.push(requirementId)
      providers.push(provider)
      if (requirementId === 13)
        return {
          status: 409,
          body: {
            error: {
              message: 'The next verdict could pass the cap of this review',
              code: 'cap_reached',
            },
          },
        }
      const stored = verdict(
        100 + requirementId,
        requirementId,
        requirementId === 11 ? 'met' : 'partial',
        {
          missing: requirementId === 12 ? ['No timeout on the clone step.'] : [],
        },
      )
      state.verdicts = [...state.verdicts, stored]
      return {
        body: {
          verdict: stored,
          review: review(judged.length, 0.12 * judged.length),
          dropped: { evidence: 0, sentences: 0 },
          files: { read: 1, omitted: 0 },
        },
      }
    })
    .on('DELETE', '/requirement-reviews/77', () => {
      ended = true
      return { status: 204, body: null }
    })
  await page.goto(DESIGN_TAB)

  // Before launch: the most it may cost, the cap, and who pays.
  const panel = page.getByRole('region', { name: 'Requirements in the code' })
  await expect(panel.getByText('$0.45 (126,000 tokens)')).toBeVisible()
  await expect(panel.getByLabel('Cap')).toHaveValue(/5\.00/)
  await expect(
    panel.getByText('This cap covers every requirement to judge, at worst.'),
  ).toBeVisible()
  await expect(
    panel.getByText(
      /on your own key or subscription\. A subscription is priced as its provider’s key/,
    ),
  ).toBeVisible()
  await expectNoSeriousViolation(page)

  await panel.getByRole('button', { name: 'Start review' }).click()
  await expect(
    panel.getByText(
      'The cap is reached: the review stopped before a call that could pass it. Raise the cap to judge the rest.',
    ),
  ).toBeVisible()
  // One request per requirement, in order; the third refused, the session ended.
  expect(judged).toEqual([11, 12, 13])
  // Every verdict names the session's provider: the browser's.
  expect(providers).toEqual([PROVIDER, PROVIDER, PROVIDER])
  expect(openBody).toEqual({ provider: PROVIDER, capUsd: 5 })
  await expect.poll(() => ended).toBe(true)
  await expect(panel.getByText('2 requirements judged.', { exact: false })).toBeVisible()

  // The verdicts show as finding cards, what is missing included, each said to be an opinion.
  await expect(panel.getByText('Partly met')).toBeVisible()
  await expect(panel.getByText('No timeout on the clone step.', { exact: false })).toBeVisible()
  await expect(panel.getByText(/^Your model’s opinion, from the source it read\./)).toHaveCount(2)
  await expect(
    panel
      .getByRole('link', { name: /apps\/api\/app\/shared\/authorization\/assert-owner\.ts:4-18/ })
      .first(),
  ).toHaveAttribute('href', /#L4-L18$/)

  await expectNoSeriousViolation(page)
  expect(api.unhandled).toEqual([])
})

test('a session too old is replaced once, with what the cap has left, and the review goes on', async ({
  page,
}) => {
  const state: State = {
    links: [
      link(1, 11, ownerCheck, 'confirmed'),
      link(3, 12, importTimeout, 'confirmed'),
      link(4, 13, webhookSecret, 'confirmed'),
    ],
    verdicts: [],
  }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  const calls: string[] = []
  const opened: unknown[] = []
  const ended: number[] = []
  const judge = (id: number) => (_url: URL, request: Request) => {
    const { requirementId } = request.postDataJSON() as { requirementId: number }
    calls.push(`${String(id)}:${String(requirementId)}`)
    if (id === 77 && requirementId === 12)
      return {
        status: 409,
        body: { error: { message: 'This review is too old', code: 'expired' } },
      }
    const stored = verdict(100 + requirementId, requirementId, 'met')
    state.verdicts = [...state.verdicts, stored]
    return {
      body: {
        verdict: stored,
        review: review(1, 0.12, id),
        dropped: { evidence: 0, sentences: 0 },
        files: { read: 1, omitted: 0 },
      },
    }
  }
  api
    .on('POST', REVIEWS, (_url, request) => {
      opened.push(request.postDataJSON())
      return { status: 201, body: { review: review(0, 0, opened.length === 1 ? 77 : 78) } }
    })
    .on('POST', '/requirement-reviews/77/verdicts', judge(77))
    .on('POST', '/requirement-reviews/78/verdicts', judge(78))
    .on('DELETE', /\/requirement-reviews\/7[78]$/, (url) => {
      ended.push(Number(url.pathname.split('/').pop()))
      return { status: 204, body: null }
    })
  await page.goto(DESIGN_TAB)
  const panel = page.getByRole('region', { name: 'Requirements in the code' })
  await panel.getByRole('button', { name: 'Start review' }).click()
  await expect(panel.getByText('3 requirements judged.', { exact: false })).toBeVisible()
  expect(calls).toEqual(['77:11', '77:12', '78:12', '78:13'])
  // The new session gets what the owner's cap has left: 5 − 0.12.
  expect(opened).toEqual([
    { provider: PROVIDER, capUsd: 5 },
    { provider: PROVIDER, capUsd: 4.88 },
  ])
  await expect.poll(() => [...ended].sort()).toEqual([77, 78])
  expect(api.unhandled).toEqual([])
})

test('an opening refused for too many live reviews says why and is not retried', async ({
  page,
}) => {
  const state: State = { links: [link(1, 11, ownerCheck, 'confirmed')], verdicts: [] }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  let openings = 0
  api.on('POST', REVIEWS, () => {
    openings += 1
    return {
      status: 409,
      body: { error: { message: 'Too many reviews', code: 'too_many_reviews' } },
    }
  })
  await page.goto(DESIGN_TAB)
  const panel = page.getByRole('region', { name: 'Requirements in the code' })
  await panel.getByRole('button', { name: 'Start review' }).click()
  await expect(
    panel.getByText(/Other reviews of your account are still running in other projects\./),
  ).toBeVisible()
  expect(openings).toBe(1)
  expect(api.calls.filter((call) => call.includes('/verdicts'))).toEqual([])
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
  await page.goto(DESIGN_TAB)
  const unreadable = page.getByRole('region', { name: 'Not judged' })
  await expect(unreadable.getByText(requirements[2].statement)).toBeVisible()
  await expect(unreadable.getByText(/a verdict reads files/)).toBeVisible()
  expect(api.unhandled).toEqual([])
})

test('a stale verdict shows its badge and offers a new verdict', async ({ page }) => {
  const state: State = {
    links: [link(1, 11, ownerCheck, 'confirmed')],
    verdicts: [verdict(201, 11, 'not_met', { stale: true, comment: 'No check before the write.' })],
  }
  const api = await openDesign(page, ['requirement-verdicts'], state)
  await page.goto(DESIGN_TAB)
  const panel = page.getByRole('region', { name: 'Requirements in the code' })
  await expect(panel.getByText('Stale', { exact: true })).toBeVisible()
  await expect(panel.getByText('Not met')).toBeVisible()
  await expect(
    panel.getByRole('button', { name: `Judge “${requirements[0].statement}” again` }),
  ).toBeEnabled()
  expect(api.unhandled).toEqual([])
})
