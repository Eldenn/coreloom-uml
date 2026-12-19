// The API, mocked for screen tests: the app is pointed at `/__api` on its own origin (through the
// runtime config of `/env.js`, as a deployment would be), and every call there is answered by a
// handler of the test, or 404 when none matches (kept in `unhandled`, so a spec can see what the
// screen asked for that the fixtures do not hold). No backend, no network.
import type { Page, Request } from '@playwright/test'

/** The API's prefix on the app's own origin, so that no call is cross-origin. */
export const API_PREFIX = '/__api'

export interface MockReply {
  status?: number
  body: unknown
}

type Reply = MockReply | ((url: URL, request: Request) => MockReply | Promise<MockReply>)

interface MockRoute {
  method: string
  path: string | RegExp
  reply: Reply
}

export class MockApi {
  /** `METHOD /path?query` of each call nothing answered. */
  readonly unhandled: string[] = []
  /** `METHOD /path?query` of each call, in order. */
  readonly calls: string[] = []
  private readonly routes: MockRoute[] = []

  /** Answers `method path` (a path of the API, or a pattern on it); the newest handler wins. */
  on(method: string, path: string | RegExp, reply: Reply): this {
    this.routes.unshift({ method, path, reply })
    return this
  }

  async answer(request: Request): Promise<MockReply> {
    const url = new URL(request.url())
    const path = url.pathname.slice(API_PREFIX.length)
    const call = `${request.method()} ${path}${url.search}`
    this.calls.push(call)
    const route = this.routes.find(
      (item) =>
        item.method === request.method() &&
        (typeof item.path === 'string' ? item.path === path : item.path.test(path)),
    )
    if (!route) {
      this.unhandled.push(call)
      return { status: 404, body: { error: { message: 'Not mocked' } } }
    }
    return typeof route.reply === 'function' ? route.reply(url, request) : route.reply
  }
}

/** Points the app at the mocked API and answers its calls with `api`. */
export async function installMockApi(page: Page, api: MockApi): Promise<void> {
  await page.route('**/env.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.__APP_CONFIG__ = { apiUrl: location.origin + ${JSON.stringify(API_PREFIX)} }`,
    }),
  )
  await page.route(
    (url) => url.pathname.startsWith(`${API_PREFIX}/`),
    async (route) => {
      const reply = await api.answer(route.request())
      await route.fulfill({
        status: reply.status ?? 200,
        contentType: 'application/json',
        body: JSON.stringify(reply.body),
      })
    },
  )
}
