import env from '#start/env'

const API = `http://localhost:${env.get('PORT')}`
const PAGES = env.get('FRONTEND_URL')

/** Uses the app as a browser does: one redirect at a time, with its cookies. */
export class Browser {
  readonly #cookies = new Map<string, string>()

  async open(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    headers.set('cookie', [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; '))
    const response = await fetch(new URL(path, API), { ...init, headers, redirect: 'manual' })
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ''] = cookie.split(';')
      const separator = pair.indexOf('=')
      this.#cookies.set(pair.slice(0, separator), pair.slice(separator + 1))
    }
    return response
  }

  /** Signs in as the person of the fake Logto, and returns the address where they land. */
  async signIn(returnTo = '/'): Promise<string> {
    const login = await this.open(`/auth/login?return_to=${encodeURIComponent(returnTo)}`)
    const provider = await fetch(locationOf(login), { redirect: 'manual' })
    return locationOf(await this.open(locationOf(provider)))
  }

  /** Asks the API for something, as the web app does. */
  async call(
    method: string,
    path: string,
    body?: object,
  ): Promise<{ status: number; body: unknown }> {
    const response = await this.open(path, {
      method,
      headers: { accept: 'application/json', 'content-type': 'application/json', origin: PAGES },
      ...(body && { body: JSON.stringify(body) }),
    })
    const text = await response.text()
    return { status: response.status, body: text === '' ? null : JSON.parse(text) }
  }
}

function locationOf(response: Response): string {
  const location = response.headers.get('location')
  if (location === null) throw new Error(`${response.url} does not redirect: ${response.status}`)
  return location
}
