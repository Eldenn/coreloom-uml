import { generateKeyPairSync } from 'node:crypto'
import { test } from '@japa/runner'
import {
  GITHUB_AGENT_PERMISSIONS,
  GITHUB_URLS,
  GithubAppSource,
  GithubFailure,
} from '#app/github/constants/github'
import GithubApi from '#app/github/services/github-api'
import type { GithubAppConfig } from '#app/github/services/github-app-config'

type Call = { url: string; init: RequestInit }

const CONFIG: GithubAppConfig = {
  source: GithubAppSource.Settings,
  appId: '1',
  slug: 'coreloom-uml',
  name: 'Coreloom UML',
  clientId: 'Iv1.client',
  clientSecret: 'client-secret',
  privateKey: generateKeyPairSync('ed25519').privateKey,
  webhookSecret: null,
  owner: null,
}
const BASIC = `Basic ${Buffer.from('Iv1.client:client-secret').toString('base64')}`
const REPOSITORY = { id: 42, owner: 'acme' }
/** The repository a token was asked for, and another, as GitHub lists them. */
const SHOP = { id: 42, name: 'shop', owner: { login: 'acme' } }
const BLOG = { id: 43, name: 'blog', owner: { login: 'acme' } }
const DENIED = { ok: false, failure: GithubFailure.Denied } as const
const UNREACHABLE = { ok: false, failure: GithubFailure.Unreachable } as const
const HOUR_MS = 3_600_000

const TOKENS = {
  access_token: 'ghu_new',
  expires_in: 28_800,
  refresh_token: 'ghr_new',
  refresh_token_expires_in: 15_897_600,
}

let restore = () => {}

/** Replaces `fetch` for one test: every call is recorded and answered by `answer`. */
function stubFetch(answer: (url: string) => Response): Call[] {
  const calls: Call[] = []
  const original = globalThis.fetch
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init: init ?? {} })
    return answer(url)
  }
  restore = () => {
    globalThis.fetch = original
  }
  return calls
}

function sent(call: Call | undefined) {
  return {
    url: call?.url,
    method: call?.init.method,
    authorization: new Headers(call?.init.headers).get('authorization'),
    body: JSON.parse(String(call?.init.body)),
  }
}

function inHours(hours: number): string {
  return new Date(Date.now() + hours * HOUR_MS).toISOString()
}

function toResponse(answer: unknown): Response {
  return answer instanceof Response ? answer : Response.json(answer)
}

/** GitHub narrowing a token, then answering what that token reaches. */
function stubNarrowing(
  options: {
    scoped?: Record<string, unknown>
    installations?: () => unknown
    repositories?: (url: string) => unknown
  } = {},
): Call[] {
  return stubFetch((url) => {
    if (url.endsWith('/token/scoped')) {
      return Response.json({
        token: 'ghu_narrow',
        expires_at: inHours(7),
        installation: {
          permissions: { ...GITHUB_AGENT_PERMISSIONS },
          repository_selection: 'selected',
        },
        ...options.scoped,
      })
    }
    if (url.includes('/repositories?')) {
      return toResponse(options.repositories?.(url) ?? { total_count: 1, repositories: [SHOP] })
    }
    return toResponse(options.installations?.() ?? { total_count: 1, installations: [{ id: 7 }] })
  })
}

test.group('GitHub - the user tokens kept for the agents', (group) => {
  group.each.teardown(() => {
    restore()
    restore = () => {}
  })

  test('trades a code for a token and its refresh token, with their ends', async ({ assert }) => {
    const calls = stubFetch(() => Response.json(TOKENS))
    const before = Date.now()
    const result = await new GithubApi().exchangeCodeForTokens(CONFIG, 'the-code')
    if (!result.ok) return assert.fail('GitHub answered a pair')

    assert.equal(result.value.accessToken, 'ghu_new')
    assert.equal(result.value.refreshToken, 'ghr_new')
    assert.closeTo(result.value.expiresAt.getTime(), before + 28_800_000, 2000)
    assert.closeTo(result.value.refreshExpiresAt.getTime(), before + 15_897_600_000, 2000)
    assert.equal(calls[0]?.url, `${GITHUB_URLS.web}/login/oauth/access_token`)
    assert.deepEqual(sent(calls[0]).body, {
      client_id: 'Iv1.client',
      client_secret: 'client-secret',
      code: 'the-code',
    })
  })

  test('refreshes a pair with its refresh token', async ({ assert }) => {
    const calls = stubFetch(() => Response.json(TOKENS))
    const result = await new GithubApi().refreshUserTokens(CONFIG, 'ghr_old')
    assert.isTrue(result.ok)
    assert.equal(calls[0]?.url, `${GITHUB_URLS.web}/login/oauth/access_token`)
    assert.deepEqual(sent(calls[0]).body, {
      client_id: 'Iv1.client',
      client_secret: 'client-secret',
      grant_type: 'refresh_token',
      refresh_token: 'ghr_old',
    })
  })

  test('refuses an answer that is not a whole pair', async ({ assert }) => {
    const github = new GithubApi()
    // The first is an App whose tokens never expire.
    for (const answer of [
      { access_token: 'ghu_new' },
      { ...TOKENS, access_token: '' },
      { ...TOKENS, refresh_token: undefined },
      { ...TOKENS, expires_in: undefined },
      { ...TOKENS, expires_in: 0 },
      { ...TOKENS, refresh_token_expires_in: '15897600' },
      { ...TOKENS, refresh_token_expires_in: Number.MAX_SAFE_INTEGER },
      { error: 'bad_refresh_token' },
      null,
    ]) {
      stubFetch(() => Response.json(answer))
      assert.deepEqual(await github.exchangeCodeForTokens(CONFIG, 'c'), DENIED)
      restore()
      stubFetch(() => Response.json(answer))
      assert.deepEqual(await github.refreshUserTokens(CONFIG, 'r'), DENIED)
      restore()
    }
  })

  test('tells a dead refresh token from a refusal of the App itself', async ({ assert }) => {
    const github = new GithubApi()
    stubFetch(() => Response.json({ error: 'bad_refresh_token' }))
    assert.deepEqual(await github.refreshUserTokens(CONFIG, 'r'), DENIED)
    restore()
    for (const answer of [
      () => Response.json({ error: 'incorrect_client_credentials' }),
      () => Response.json({ error: 'unsupported_grant_type' }),
      () => new Response('Not Found', { status: 404 }),
    ]) {
      stubFetch(answer)
      assert.deepEqual(await github.refreshUserTokens(CONFIG, 'r'), {
        ok: false,
        failure: GithubFailure.Unavailable,
      })
      restore()
    }
  })

  test('says GitHub is unreachable on a 503', async ({ assert }) => {
    const github = new GithubApi()
    stubFetch(() => new Response('later', { status: 503 }))
    assert.deepEqual(await github.exchangeCodeForTokens(CONFIG, 'c'), UNREACHABLE)
    assert.deepEqual(await github.refreshUserTokens(CONFIG, 'r'), UNREACHABLE)
    assert.deepEqual(await github.narrowUserToken(CONFIG, 'ghu', REPOSITORY), UNREACHABLE)
    assert.deepEqual(await github.revokeAuthorization(CONFIG, 'ghu'), UNREACHABLE)
  })

  test('narrows a token to one repository and the rights of the agents', async ({ assert }) => {
    const expiresAt = inHours(7)
    const calls = stubNarrowing({ scoped: { expires_at: expiresAt } })
    assert.deepEqual(await new GithubApi().narrowUserToken(CONFIG, 'ghu_wide', REPOSITORY), {
      ok: true,
      value: {
        token: 'ghu_narrow',
        expiresAt: new Date(expiresAt),
        repository: { owner: 'acme', name: 'shop' },
      },
    })
    assert.deepEqual(sent(calls[0]), {
      url: `${GITHUB_URLS.api}/applications/Iv1.client/token/scoped`,
      method: 'POST',
      authorization: BASIC,
      body: {
        access_token: 'ghu_wide',
        target: 'acme',
        repository_ids: [42],
        permissions: GITHUB_AGENT_PERMISSIONS,
      },
    })
    // What the narrowed token reaches is asked with that token, never with the wide one.
    assert.lengthOf(calls, 3)
    for (const call of calls.slice(1)) {
      assert.equal(new Headers(call.init.headers).get('authorization'), 'Bearer ghu_narrow')
    }
  })

  test('never asks for the rights to change workflows', ({ assert }) => {
    assert.deepEqual(GITHUB_AGENT_PERMISSIONS, {
      contents: 'write',
      issues: 'write',
      pull_requests: 'write',
      checks: 'read',
      actions: 'read',
      metadata: 'read',
    })
  })

  test('refuses a narrowed token whose rights or end are not those asked', async ({ assert }) => {
    const permissions = { ...GITHUB_AGENT_PERMISSIONS }
    const selected = { repository_selection: 'selected' }
    for (const scoped of [
      { token: undefined },
      { token: '' },
      { expires_at: null },
      { expires_at: undefined },
      { expires_at: 'soon' },
      { expires_at: inHours(-1) },
      { installation: null },
      { installation: {} },
      { installation: { ...selected, permissions: null } },
      { installation: { ...selected, permissions: { ...permissions, workflows: 'write' } } },
      { installation: { ...selected, permissions: { ...permissions, administration: 'read' } } },
      { installation: { ...selected, permissions: { ...permissions, checks: 'write' } } },
      { installation: { ...selected, permissions: { ...permissions, contents: 'admin' } } },
      { installation: { ...selected, permissions: { ...permissions, constructor: 'read' } } },
      // A token for all repositories would also reach one added after the check.
      { installation: { permissions, repository_selection: 'all' } },
      { installation: { permissions } },
    ]) {
      stubNarrowing({ scoped })
      assert.deepEqual(
        await new GithubApi().narrowUserToken(CONFIG, 'ghu_wide', REPOSITORY),
        DENIED,
        JSON.stringify(scoped),
      )
      restore()
    }
  })

  test('refuses a narrowed token that does not reach that repository only', async ({ assert }) => {
    const two = { total_count: 2, installations: [{ id: 7 }, { id: 8 }] }
    for (const answers of [
      { repositories: () => ({ total_count: 0, repositories: [] }) },
      { repositories: () => ({ total_count: 1, repositories: [BLOG] }) },
      { repositories: () => ({ total_count: 2, repositories: [SHOP, BLOG] }) },
      // More repositories than the page shows.
      { repositories: () => ({ total_count: 9, repositories: [SHOP] }) },
      { repositories: () => ({ repositories: [SHOP] }) },
      { repositories: () => ({ total_count: 1 }) },
      { repositories: () => ({ total_count: 1, repositories: [null] }) },
      { installations: () => ({ total_count: 0, installations: [] }) },
      { installations: () => ({ total_count: 2, installations: [{ id: 7 }] }) },
      { installations: () => ({ total_count: 1 }) },
      { installations: () => ({ total_count: 1, installations: [{ id: '7/../8' }] }) },
      // The other installation still gives a repository.
      {
        installations: () => two,
        repositories: (url: string) => ({
          total_count: 1,
          repositories: [url.includes('/7/') ? SHOP : BLOG],
        }),
      },
    ]) {
      stubNarrowing(answers)
      assert.deepEqual(
        await new GithubApi().narrowUserToken(CONFIG, 'ghu_wide', REPOSITORY),
        DENIED,
      )
      restore()
    }
  })

  test('answers the name GitHub gives the repository now', async ({ assert }) => {
    stubNarrowing({
      repositories: () => ({
        total_count: 1,
        repositories: [{ id: 42, name: 'store', owner: { login: 'Acme' } }],
      }),
    })
    const result = await new GithubApi().narrowUserToken(CONFIG, 'ghu_wide', REPOSITORY)
    if (!result.ok) return assert.fail('GitHub answered a token')
    assert.deepEqual(result.value.repository, { owner: 'Acme', name: 'store' })
  })

  test('refuses a repository moved to another owner, or without a usable name', async ({
    assert,
  }) => {
    for (const repository of [
      { ...SHOP, owner: { login: 'globex' } },
      { id: 42 },
      { ...SHOP, owner: null },
      { ...SHOP, owner: { login: 7 } },
      { ...SHOP, name: undefined },
      { ...SHOP, name: '..' },
      { ...SHOP, name: 'shop/../blog' },
    ]) {
      stubNarrowing({ repositories: () => ({ total_count: 1, repositories: [repository] }) })
      assert.deepEqual(
        await new GithubApi().narrowUserToken(CONFIG, 'ghu_wide', REPOSITORY),
        DENIED,
        JSON.stringify(repository),
      )
      restore()
    }
  })

  test('tells a refusal of the App itself from one of the repository', async ({ assert }) => {
    for (const [status, failure] of [
      [401, GithubFailure.Unavailable],
      [403, GithubFailure.Denied],
      [404, GithubFailure.Denied],
      [422, GithubFailure.Denied],
    ] as const) {
      const calls = stubFetch(() => new Response('no', { status }))
      assert.deepEqual(await new GithubApi().narrowUserToken(CONFIG, 'ghu_wide', REPOSITORY), {
        ok: false,
        failure,
      })
      assert.lengthOf(calls, 1)
      restore()
    }
    // The narrowed token refused, not the App.
    stubNarrowing({ installations: () => new Response('no', { status: 401 }) })
    assert.deepEqual(await new GithubApi().narrowUserToken(CONFIG, 'ghu_wide', REPOSITORY), DENIED)
  })

  test('accepts an end up to a minute past 8 hours, for clocks that differ', async ({ assert }) => {
    const github = new GithubApi()
    stubNarrowing({ scoped: { expires_at: inHours(8 + 59 / 3600) } })
    assert.isTrue((await github.narrowUserToken(CONFIG, 'ghu_wide', REPOSITORY)).ok)
    restore()
    stubNarrowing({ scoped: { expires_at: inHours(8 + 61 / 3600) } })
    assert.deepEqual(await github.narrowUserToken(CONFIG, 'ghu_wide', REPOSITORY), DENIED)
  })

  test('gives no token when GitHub fails to list what it reaches', async ({ assert }) => {
    const later = () => new Response('later', { status: 503 })
    for (const answers of [{ installations: later }, { repositories: later }]) {
      const calls = stubNarrowing(answers)
      assert.deepEqual(
        await new GithubApi().narrowUserToken(CONFIG, 'ghu_wide', REPOSITORY),
        UNREACHABLE,
      )
      assert.lengthOf(calls, 'installations' in answers ? 2 : 3)
      restore()
    }
  })

  test('accepts another installation that gives the token nothing', async ({ assert }) => {
    stubNarrowing({
      installations: () => ({
        total_count: 2,
        installations: [{ id: 7, suspended_at: null }, { id: 8 }],
      }),
      repositories: (url) =>
        url.includes('/7/')
          ? { total_count: 1, repositories: [SHOP] }
          : { total_count: 0, repositories: [] },
    })
    const result = await new GithubApi().narrowUserToken(CONFIG, 'ghu_wide', REPOSITORY)
    assert.isTrue(result.ok)
  })

  test('refuses a token that shows a suspended installation', async ({ assert }) => {
    stubNarrowing({
      installations: () => ({
        total_count: 2,
        installations: [{ id: 7 }, { id: 9, suspended_at: '2026-01-01T00:00:00Z' }],
      }),
      repositories: (url) =>
        url.includes('/7/')
          ? { total_count: 1, repositories: [SHOP] }
          : { total_count: 0, repositories: [] },
    })
    assert.deepEqual(await new GithubApi().narrowUserToken(CONFIG, 'ghu_wide', REPOSITORY), DENIED)
  })

  test('says which rights the installations have not accepted', async ({ assert }) => {
    const stub = (installations: unknown[]) =>
      stubFetch((url) =>
        Response.json(url.endsWith('/user') ? { id: 501, login: 'octo' } : { installations }),
      )
    const missing = async (installations: unknown[]) => {
      stub(installations)
      const access = await new GithubApi().readAgentAccess('ghu')
      restore()
      return access.ok ? access.value : access.failure
    }
    const user = { id: 501, login: 'octo' }
    const all = { ...GITHUB_AGENT_PERMISSIONS, checks: 'write', 'made-up': 'read' }
    assert.deepEqual(await missing([{ id: 7, permissions: all }]), { user, missingPermissions: [] })
    assert.deepEqual(
      await missing([
        { id: 7, permissions: all },
        { id: 8, permissions: { ...all, contents: 'read', issues: '<b>' } },
        { id: 9, permissions: {}, suspended_at: '2026-01-01T00:00:00Z' },
      ]),
      { user, missingPermissions: ['contents:write', 'issues:write'] },
    )
    const none = await missing([{ id: 7 }])
    assert.deepEqual(none, {
      user,
      missingPermissions: Object.entries(GITHUB_AGENT_PERMISSIONS).map((right) => right.join(':')),
    })
  })

  test('revokes the whole authorization', async ({ assert }) => {
    const calls = stubFetch(() => new Response(null, { status: 204 }))
    assert.deepEqual(await new GithubApi().revokeAuthorization(CONFIG, 'ghu'), {
      ok: true,
      value: null,
    })
    assert.deepEqual(sent(calls[0]), {
      url: `${GITHUB_URLS.api}/applications/Iv1.client/grant`,
      method: 'DELETE',
      authorization: BASIC,
      body: { access_token: 'ghu' },
    })
  })
})
