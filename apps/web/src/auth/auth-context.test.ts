import { QueryClient } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'

const user = { id: 1 }

/** The current user once the API has answered `status` to a page where someone is signed in. */
async function after(status: number) {
  // The API client reads its address from `window` when it is loaded.
  vi.stubGlobal('window', {})
  vi.stubGlobal('fetch', () => Promise.resolve(new Response('{}', { status })))
  const { ME_QUERY_KEY, meQueryOptions } = await import('@/auth/auth-context')
  const client = new QueryClient()
  client.setQueryData(ME_QUERY_KEY, user as never)
  return client.fetchQuery({ ...meQueryOptions, retry: false, staleTime: 0 })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it('keeps the signed-in user while the API is away', async () => {
  expect(await after(502)).toEqual(user)
})

it('forgets the user when the API answers 401', async () => {
  expect(await after(401)).toBeNull()
})
