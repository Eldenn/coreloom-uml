import db from '@adonisjs/lucid/services/db'
import { test } from '@japa/runner'
import { DeprecatedSurface } from '#app/deprecated-calls/constants/deprecated-surface'
import { countDeprecatedCall } from '#app/deprecated-calls/services/deprecated-calls'
import User from '#app/users/models/user'
import { captureLogs } from '#tests/helpers/leaks'

test.group('Deprecated calls - counting', () => {
  test('never throws when the database refuses the count, and logs no content', async ({
    assert,
  }) => {
    const user = new User()
    user.id = 7
    const original = db.rawQuery.bind(db)
    db.rawQuery = (() => {
      throw new Error('connection lost')
    }) as unknown as typeof db.rawQuery
    const logs = captureLogs()
    try {
      await countDeprecatedCall(user, DeprecatedSurface.ConformanceRoute)
    } finally {
      db.rawQuery = original
      logs.restore()
    }
    assert.lengthOf(logs.lines, 1)
    assert.include(logs.lines[0], 'deprecated call not counted')
    assert.include(logs.lines[0], DeprecatedSurface.ConformanceRoute)
    assert.notInclude(logs.lines[0], 'connection lost')
  })
})
