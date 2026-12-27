import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import User from '#app/users/models/user'
import env from '#start/env'
import { Browser } from '#tests/helpers/browser'
import { logto, useFakeLogto } from '#tests/helpers/fake-logto'

const PAGES = env.get('FRONTEND_URL')
const ADA = { sub: 'ada', email: 'ada@coreloom.test', email_verified: true, name: 'Ada' }
const PASSWORD = 'a-very-strong-passphrase'

test.group('Coreloom Auth', (group) => {
  group.setup(useFakeLogto)
  group.each.setup(() => {
    logto.person = ADA
    // Not a global transaction: each request of a sign-in uses its own connection.
    return async () => {
      await User.query()
        .whereIn('email', [ADA.email, 'grace@coreloom.test', 'new@coreloom.test'])
        .delete()
    }
  })

  test('says how people sign in', async ({ assert }) => {
    const { body } = await new Browser().call('GET', '/auth/options')
    assert.deepEqual(body, { registrationEnabled: false, coreloomAuth: true })
  })

  test('opens for someone new, the first one being the admin', async ({ assert }) => {
    const ada = new Browser()
    assert.equal(await ada.signIn('/projects?new=true'), `${PAGES}/projects?new=true`)
    const me = await ada.call('GET', '/auth/me')
    assert.containSubset(me.body, {
      user: { email: ADA.email, fullName: 'Ada', isAdmin: true, managedByEnvironment: false },
    })

    logto.person = { ...ADA, sub: 'grace', email: 'grace@coreloom.test', name: 'Grace' }
    const grace = new Browser()
    await grace.signIn()
    assert.containSubset((await grace.call('GET', '/auth/me')).body, { user: { isAdmin: false } })
    assert.equal((await grace.call('GET', '/admin/web-search')).status, 404)
    assert.equal((await ada.call('GET', '/admin/web-search')).status, 200)
  })

  test('gives back an older account whose email was checked, and no other', async ({ assert }) => {
    const older = await User.create({ email: ADA.email, password: PASSWORD, fullName: 'Old Ada' })
    assert.equal(await new Browser().signIn(), `${PAGES}/?auth_error=email_in_use`)

    await older.merge({ emailVerifiedAt: DateTime.now() }).save()
    const browser = new Browser()
    await browser.signIn()
    assert.containSubset((await browser.call('GET', '/auth/me')).body, {
      user: { id: older.id, fullName: 'Old Ada' },
    })
  })

  test('follows a new email, unless someone else has it', async ({ assert }) => {
    await new Browser().signIn()
    logto.person = { ...ADA, email: 'new@coreloom.test' }
    const browser = new Browser()
    await browser.signIn()
    assert.containSubset((await browser.call('GET', '/auth/me')).body, {
      user: { email: 'new@coreloom.test' },
    })
    await User.create({ email: 'grace@coreloom.test', password: PASSWORD })
    logto.person = { ...ADA, email: 'grace@coreloom.test' }
    assert.equal(await new Browser().signIn(), `${PAGES}/?auth_error=email_in_use`)
  })

  test('leaves no way in with a password', async ({ assert }) => {
    await User.create({ email: ADA.email, password: PASSWORD })
    const body = { email: ADA.email, password: PASSWORD }
    for (const path of ['login', 'register', 'forgot-password', 'reset-password']) {
      const { status } = await new Browser().call('POST', `/auth/${path}`, body)
      assert.equal(status, 404, path)
    }
    await User.query().where('email', ADA.email).delete()
    const browser = new Browser()
    await browser.signIn()
    const change = { currentPassword: PASSWORD, newPassword: `${PASSWORD}-2` }
    assert.equal((await browser.call('PUT', '/account/password', change)).status, 404)
    assert.equal((await browser.call('PATCH', '/account', { email: 'x@y.zz' })).status, 403)
    assert.equal((await browser.call('PATCH', '/account', { fullName: 'A.' })).status, 200)
  })

  test('closes here, and says where to sign out of the rest', async ({ assert }) => {
    const browser = new Browser()
    await browser.signIn()
    const { status, body } = await browser.call('POST', '/auth/logout')
    assert.equal(status, 200)
    assert.include(JSON.stringify(body), `${logto.issuer}/session/end`)
    assert.equal((await browser.call('GET', '/auth/me')).status, 401)
  })

  test('closes when the person signs out of another app', async ({ assert }) => {
    const browser = new Browser()
    await browser.signIn()
    const { status } = await new Browser().open('/auth/backchannel-logout', {
      method: 'POST',
      body: new URLSearchParams({ logout_token: await logto.logoutToken('ada') }),
    })
    assert.equal(status, 204)
    assert.equal((await browser.call('GET', '/auth/me')).status, 401)
  })

  test('deletes an account once its email was typed', async ({ assert }) => {
    const browser = new Browser()
    await browser.signIn()
    const remove = (email: string) => browser.call('DELETE', '/account', { email })
    assert.equal((await remove('other@coreloom.test')).status, 400)
    assert.equal((await remove(ADA.email)).status, 204)
    assert.isNull(await User.findBy('email', ADA.email))
  })
})
