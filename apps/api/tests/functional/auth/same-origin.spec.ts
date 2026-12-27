import testUtils from '@adonisjs/core/services/test_utils'
import { test } from '@japa/runner'
import User from '#app/users/models/user'
import env from '#start/env'

test.group('Requests from other sites', (group) => {
  group.each.setup(() => testUtils.db().withGlobalTransaction())

  test('are refused when they change something with the session', async ({ client }) => {
    const user = await User.create({ email: 'ada@example.com', password: 'a-long-passphrase' })
    const rename = (origin: string) =>
      client.patch('/account').header('origin', origin).loginAs(user).json({ fullName: 'Ada' })

    for (const origin of ['http://notes.coreloom.localhost', 'null']) {
      ;(await rename(origin)).assertStatus(403)
    }
    ;(await rename(env.get('FRONTEND_URL'))).assertStatus(200)
  })

  test('are left to the token they carry, when they have one', async ({ client }) => {
    const response = await client
      .post('/projects')
      .header('origin', 'http://notes.coreloom.localhost')
      .header('authorization', 'Bearer clu_unknown')
      .header('accept', 'application/json')
    response.assertStatus(401)
  })
})
