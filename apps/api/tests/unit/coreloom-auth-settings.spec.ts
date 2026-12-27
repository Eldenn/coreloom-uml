import { test } from '@japa/runner'
import { coreloomAuthFrom } from '#app/auth/services/coreloom-auth'

const ALL = {
  OIDC_ISSUER: 'http://auth.coreloom.localhost/oidc',
  OIDC_CLIENT_ID: 'uml',
  OIDC_CLIENT_SECRET: 'secret',
}

test.group('Settings of Coreloom Auth', () => {
  test('are used when they are all there', ({ assert }) => {
    assert.deepEqual(coreloomAuthFrom(ALL), {
      issuer: ALL.OIDC_ISSUER,
      clientId: 'uml',
      clientSecret: 'secret',
    })
  })

  test('are left out when there is none, and refused when one is missing', ({ assert }) => {
    assert.isNull(coreloomAuthFrom({}))
    assert.isNull(coreloomAuthFrom({ OIDC_ISSUER: '', OIDC_CLIENT_ID: '' }))
    assert.throws(() => coreloomAuthFrom({ ...ALL, OIDC_CLIENT_SECRET: '' }))
  })
})
