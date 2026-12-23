import { test } from '@japa/runner'
import { listensOnLocalhostOnly, publicApiUrl } from '#app/shared/http/public-api-url'

test.group('publicApiUrl', () => {
  const local = { port: 3333, nodeEnv: 'development' }

  test('is the configured address, trimmed, in every environment', ({ assert }) => {
    for (const nodeEnv of ['development', 'production', 'test']) {
      const configured = ' https://api.uml.example.com '
      assert.equal(
        publicApiUrl({ ...local, configured, nodeEnv }),
        'https://api.uml.example.com',
        nodeEnv,
      )
    }
  })

  test('is this machine in development when none is configured', ({ assert }) => {
    for (const configured of [undefined, '', ' ']) {
      assert.equal(publicApiUrl({ ...local, configured }), 'http://localhost:3333')
    }
  })

  test('is unknown elsewhere: a deployment must say it', ({ assert }) => {
    assert.isUndefined(publicApiUrl({ ...local, configured: undefined, nodeEnv: 'production' }))
  })
})

test.group('listensOnLocalhostOnly', () => {
  test('tells an API a container on this machine may not reach', ({ assert }) => {
    for (const host of ['localhost', '127.0.0.1', '127.0.1.1', '::1']) {
      assert.isTrue(listensOnLocalhostOnly('http://localhost:3333', host), host)
    }
    assert.isTrue(listensOnLocalhostOnly('http://127.0.0.1:3333', 'localhost'))
  })

  test('says nothing of an API that listens beyond, or that a proxy publishes', ({ assert }) => {
    assert.isFalse(listensOnLocalhostOnly('http://localhost:3333', '0.0.0.0'))
    assert.isFalse(listensOnLocalhostOnly('https://api.uml.example.com', 'localhost'))
    assert.isFalse(listensOnLocalhostOnly(undefined, 'localhost'))
    assert.isFalse(listensOnLocalhostOnly('not a URL', 'localhost'))
  })
})
