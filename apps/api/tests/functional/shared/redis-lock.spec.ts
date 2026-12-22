import redis from '@adonisjs/redis/services/main'
import { test } from '@japa/runner'
import { withRedisLock } from '#app/shared/redis/redis-lock'

const KEY = 'tests:redis-lock'
const LOCK = { key: KEY, ttlMs: 5000, waitMs: 0, retryMs: 10 }

test.group('withRedisLock', (group) => {
  group.each.setup(async () => {
    await redis.del(KEY)
    return async () => {
      await redis.del(KEY)
    }
  })

  test('answers the work done, a null one included, and frees the lock', async ({ assert }) => {
    assert.deepEqual(await withRedisLock(LOCK, async () => null), { acquired: true, value: null })
    assert.equal(await redis.exists(KEY), 0)
    await assert.rejects(
      () =>
        withRedisLock(LOCK, async () => {
          throw new Error('boom')
        }),
      'boom',
    )
    assert.equal(await redis.exists(KEY), 0)
  })

  test('says it stayed busy, and waits up to its limit', async ({ assert }) => {
    await redis.set(KEY, 'someone-else', 'PX', 100)
    const never = async () => assert.fail('the lock was held')
    assert.deepEqual(await withRedisLock(LOCK, never), { acquired: false })
    const waited = await withRedisLock({ ...LOCK, waitMs: 2000 }, async () => 'done')
    assert.deepEqual(waited, { acquired: true, value: 'done' })
  })

  test('never frees a lock taken again after its own ended', async ({ assert }) => {
    await withRedisLock(LOCK, async () => {
      await redis.set(KEY, 'someone-else')
    })
    assert.equal(await redis.get(KEY), 'someone-else')
  })

  test('stops waiting for a caller that went away', async ({ assert }) => {
    await redis.set(KEY, 'someone-else')
    const signal = AbortSignal.timeout(30)
    await assert.rejects(() => withRedisLock({ ...LOCK, waitMs: 2000, signal }, async () => 'done'))
  })
})
