import { test } from '@japa/runner'
import { RESEARCH_DENIED_RANGES } from '#app/research/constants/research'
import { WATCH_DENIED_RANGES } from '#app/watch/constants/watch'
import {
  WEBHOOK_DENIED_RANGES,
  WEBHOOK_LIMITS,
  WebhookFailure,
} from '#app/webhooks/constants/webhooks'
import {
  checkWebhookUrl,
  isDeniedWebhookAddress,
  webhooksRequireHttps,
  webhookUrlProblem,
} from '#app/webhooks/services/webhook-address'

/** The first and last address of an IPv4 range, written `a.b.c.d/n`. */
function ipv4Bounds(range: string): [string, string] {
  const [base, prefix] = range.split('/')
  const value = base.split('.').reduce((total, part) => total * 256 + Number(part), 0)
  const size = 2 ** (32 - Number(prefix))
  const toText = (number: number) =>
    [24, 16, 8, 0].map((shift) => Math.floor(number / 2 ** shift) % 256).join('.')
  return [toText(value), toText(value + size - 1)]
}

const resolveTo =
  (...addresses: string[]) =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))

test.group('Webhooks - denied addresses', () => {
  test('denies every range of the research and the watch lists, first and last address', ({
    assert,
  }) => {
    const ipv4 = [...RESEARCH_DENIED_RANGES, ...WATCH_DENIED_RANGES.ipv4]
    for (const range of ipv4) {
      for (const address of ipv4Bounds(range)) {
        assert.isTrue(isDeniedWebhookAddress(address), `${address} (${range})`)
      }
    }
    for (const range of WATCH_DENIED_RANGES.ipv6) {
      assert.isTrue(isDeniedWebhookAddress(range.split('/')[0]), range)
    }
  })

  test('denies loopback, private, link-local and multicast IPv6 addresses', ({ assert }) => {
    for (const address of ['::', '::1', 'fd12:3456::1', 'fc00::1', 'fe80::1', 'ff02::1']) {
      assert.isTrue(isDeniedWebhookAddress(address), address)
    }
  })

  test('reads an IPv4 address carried in IPv6, whatever its spelling', ({ assert }) => {
    for (const address of [
      '::ffff:10.0.0.1',
      '::ffff:a00:1',
      '0:0:0:0:0:ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '64:ff9b::192.168.1.1',
      '::10.0.0.1',
    ]) {
      assert.isTrue(isDeniedWebhookAddress(address), address)
    }
    assert.isFalse(isDeniedWebhookAddress('::ffff:93.184.216.34'))
  })

  test('lets public addresses through, and denies what is not an address', ({ assert }) => {
    for (const address of ['93.184.216.34', '1.1.1.1', '2606:4700:4700::1111', '8.8.8.8']) {
      assert.isFalse(isDeniedWebhookAddress(address), address)
    }
    assert.isTrue(isDeniedWebhookAddress('example.com'))
    assert.isTrue(isDeniedWebhookAddress(''))
    assert.isTrue(isDeniedWebhookAddress('fe80::1%eth0'))
  })

  test('denies the IPv6 ranges that embed or route to IPv4, and the reserved ones', ({
    assert,
  }) => {
    const denied: [string, string][] = [
      ['::ffff:0:7f00:1', 'SIIT, loopback'],
      ['::ffff:0:5db8:d822', 'SIIT, public'],
      ['64:ff9b:1::7f00:1', 'local NAT64'],
      ['64:ff9b:1:ffff::1', 'local NAT64, end'],
      ['2002:7f00:1::', '6to4, loopback'],
      ['2002:5db8:d822::1', '6to4, public'],
      ['2001::1', 'Teredo'],
      ['2001:0:ffff:ffff::1', 'Teredo, end'],
      ['100::1', 'discard-only'],
      ['100::ffff:ffff:ffff:ffff', 'discard-only, end'],
      ['2001:db8::1', 'documentation'],
      ['2001:db8:ffff::1', 'documentation, end'],
    ]
    for (const [address, label] of denied) {
      assert.isTrue(isDeniedWebhookAddress(address), `${address} (${label})`)
    }
    // Their public neighbours.
    for (const address of ['2001:1::1', '2001:db9::1', '2003::1', '100:0:0:1::1', '64:ff9b:2::1']) {
      assert.isFalse(isDeniedWebhookAddress(address), address)
    }
  })

  test('denies the reserved IPv4 ranges added to the watch list', ({ assert }) => {
    for (const range of ['192.0.0.0/24', '198.18.0.0/15']) {
      for (const address of ipv4Bounds(range)) {
        assert.isTrue(isDeniedWebhookAddress(address), `${address} (${range})`)
        assert.isTrue(isDeniedWebhookAddress(`::ffff:${address}`), `::ffff:${address}`)
      }
    }
    for (const address of ['192.0.1.0', '191.255.255.255', '198.17.255.255', '198.20.0.0']) {
      assert.isFalse(isDeniedWebhookAddress(address), address)
    }
  })

  test('the list holds every range of the watch list (a superset)', ({ assert }) => {
    for (const range of WATCH_DENIED_RANGES.ipv4) {
      assert.include(WEBHOOK_DENIED_RANGES.ipv4 as readonly string[], range)
    }
    for (const range of WATCH_DENIED_RANGES.ipv6) {
      assert.include(WEBHOOK_DENIED_RANGES.ipv6 as readonly string[], range)
    }
  })
})

test.group('Webhooks - URL form', () => {
  test('requires https in production only', ({ assert }) => {
    assert.isTrue(webhooksRequireHttps('production'))
    assert.isFalse(webhooksRequireHttps('development'))
    assert.isFalse(webhooksRequireHttps('test'))
    assert.isFalse(webhookUrlProblem('http://hooks.example.com/x', { requireHttps: true }).ok)
    assert.isTrue(webhookUrlProblem('http://hooks.example.com/x', { requireHttps: false }).ok)
    assert.isTrue(webhookUrlProblem('https://hooks.example.com/x?a=1', { requireHttps: true }).ok)
  })

  test('refuses relative URLs, other schemes, credentials, fragments and long URLs', ({
    assert,
  }) => {
    const refused = [
      '/hooks',
      'hooks.example.com/x',
      'ftp://hooks.example.com/x',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://user:pass@hooks.example.com/x',
      'https://user@hooks.example.com/x',
      'https://hooks.example.com/x#part',
      'https://hooks.example.com/x#',
      `https://hooks.example.com/${'a'.repeat(WEBHOOK_LIMITS.urlMaxLength)}`,
    ]
    for (const url of refused) {
      const problem = webhookUrlProblem(url, { requireHttps: false })
      assert.isFalse(problem.ok, url)
      if (!problem.ok) {
        assert.equal(problem.failure, WebhookFailure.InvalidUrl)
        assert.notInclude(problem.message, 'hooks.example.com')
      }
    }
  })
})

test.group('Webhooks - URL check', () => {
  test('refuses a name when any of its addresses is denied', async ({ assert }) => {
    const options = { requireHttps: true, resolve: resolveTo('93.184.216.34', '10.0.0.5') }
    const checked = await checkWebhookUrl('https://hooks.example.com/x', options)
    assert.isFalse(checked.ok)
    if (!checked.ok) assert.equal(checked.failure, WebhookFailure.DeniedAddress)
  })

  test('answers the first address of a name that resolves to public ones only', async ({
    assert,
  }) => {
    const checked = await checkWebhookUrl('https://hooks.example.com/x', {
      requireHttps: true,
      resolve: resolveTo('93.184.216.34', '2606:4700:4700::1111'),
    })
    assert.isTrue(checked.ok)
    if (checked.ok) {
      assert.deepEqual(checked.address, { address: '93.184.216.34', family: 4 })
      assert.equal(checked.host, 'hooks.example.com')
    }
  })

  test('checks an IP literal host without resolving it', async ({ assert }) => {
    let resolved = 0
    const resolve = async () => {
      resolved++
      return []
    }
    for (const url of [
      'https://127.0.0.1/x',
      'https://[::1]/x',
      'https://[::ffff:10.0.0.1]/x',
      'https://169.254.169.254/latest',
      'https://0.0.0.0/x',
    ]) {
      const checked = await checkWebhookUrl(url, { requireHttps: true, resolve })
      assert.isFalse(checked.ok, url)
      if (!checked.ok) assert.equal(checked.failure, WebhookFailure.DeniedAddress)
    }
    const literal = await checkWebhookUrl('https://93.184.216.34/x', {
      requireHttps: true,
      resolve,
    })
    assert.isTrue(literal.ok)
    assert.equal(resolved, 0)
  })

  test('a name that does not resolve is a network failure', async ({ assert }) => {
    const failing = async () => {
      throw new Error('ENOTFOUND')
    }
    for (const resolve of [failing, resolveTo()]) {
      const checked = await checkWebhookUrl('https://nowhere.example/x', {
        requireHttps: true,
        resolve,
      })
      assert.isFalse(checked.ok)
      if (!checked.ok) assert.equal(checked.failure, WebhookFailure.Network)
    }
  })

  test('lets an address through only when it is named as allowed', async ({ assert }) => {
    const options = { requireHttps: false, resolve: resolveTo('127.0.0.1') }
    assert.isFalse((await checkWebhookUrl('http://local.test/x', options)).ok)
    const allowed = { ...options, allowedAddresses: ['127.0.0.1'] }
    assert.isTrue((await checkWebhookUrl('http://local.test/x', allowed)).ok)
  })

  test('refuses the names of this machine without resolving them', async ({ assert }) => {
    let resolved = 0
    const resolve = async () => {
      resolved++
      return [{ address: '93.184.216.34', family: 4 }]
    }
    for (const url of [
      'https://localhost/x',
      'https://LOCALHOST./x',
      'https://api.localhost/x',
      'https://localhost.localdomain/x',
      'https://ip6-localhost/x',
      'https://ip6-loopback/x',
    ]) {
      const checked = await checkWebhookUrl(url, { requireHttps: true, resolve })
      assert.isFalse(checked.ok, url)
      if (!checked.ok) assert.equal(checked.failure, WebhookFailure.DeniedAddress)
    }
    assert.equal(resolved, 0)
    assert.isTrue(
      (await checkWebhookUrl('https://notlocalhost.example/x', { requireHttps: true, resolve })).ok,
    )
  })

  test('gives up a resolution that takes longer than its limit', async ({ assert }) => {
    const started = Date.now()
    const checked = await checkWebhookUrl('https://slow.example/x', {
      requireHttps: true,
      resolve: () => new Promise(() => {}),
      resolveTimeoutMs: 100,
    })
    assert.isFalse(checked.ok)
    if (!checked.ok) assert.equal(checked.failure, WebhookFailure.Timeout)
    assert.isBelow(Date.now() - started, 1000)
  })
})
