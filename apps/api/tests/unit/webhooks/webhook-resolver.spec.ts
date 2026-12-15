import { test } from '@japa/runner'
import WebhookResolver, { type AddressQueries } from '#app/webhooks/services/webhook-resolver'

/** A stand-in for c-ares: each record type answers its addresses, or fails like c-ares does. */
function queries(answers: { a?: string[] | Error; aaaa?: string[] | Error }): () => AddressQueries {
  const answer = (value: string[] | Error | undefined) =>
    value instanceof Error || value === undefined
      ? Promise.reject(value ?? Object.assign(new Error('queryA ENODATA'), { code: 'ENODATA' }))
      : Promise.resolve(value)
  return () =>
    ({
      resolve4: () => answer(answers.a),
      resolve6: () => answer(answers.aaaa),
    }) as unknown as AddressQueries
}

test.group('Webhooks - resolver', () => {
  test('answers the A then the AAAA addresses of a name', async ({ assert }) => {
    const resolver = new WebhookResolver(
      queries({ a: ['93.184.216.34'], aaaa: ['2606:2800:220:1::248'] }),
    )
    assert.deepEqual(await resolver.resolve('hooks.example.com'), [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1::248', family: 6 },
    ])
  })

  test('a name with one record type only still resolves', async ({ assert }) => {
    const v6only = new WebhookResolver(queries({ aaaa: ['2606:2800:220:1::248'] }))
    assert.deepEqual(await v6only.resolve('v6.example.com'), [
      { address: '2606:2800:220:1::248', family: 6 },
    ])
  })

  test('a name with no address fails', async ({ assert }) => {
    const none = new WebhookResolver(
      queries({ a: Object.assign(new Error('queryA ENOTFOUND'), { code: 'ENOTFOUND' }) }),
    )
    await assert.rejects(() => none.resolve('nowhere.example'), /ENOTFOUND/)
  })
})
