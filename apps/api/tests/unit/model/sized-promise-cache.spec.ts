import { test } from '@japa/runner'
import { SizedPromiseCache } from '#app/model/services/sized-promise-cache'

/** A value of a given size, and a loader that counts its calls. */
type Sized = { name: string; size: number }

function cacheOf(maxEntries: number, maxSize: number) {
  const loads: string[] = []
  const cache = new SizedPromiseCache<Sized>({
    maxEntries,
    maxSize,
    sizeOf: (value) => value.size,
  })
  const get = (name: string, size: number) =>
    cache.get(name, async () => {
      loads.push(name)
      return { name, size }
    })
  return { cache, get, loads }
}

test.group('SizedPromiseCache', () => {
  test('loads a key once and answers it from the cache after', async ({ assert }) => {
    const { cache, get, loads } = cacheOf(8, 100)
    const [first, second] = await Promise.all([get('a', 10), get('a', 10)])
    assert.strictEqual(first, second)
    assert.deepEqual(loads, ['a'])
    await get('a', 10)
    assert.deepEqual(loads, ['a'])
    assert.deepEqual(cache.keys(), ['a'])
    assert.equal(cache.size(), 10)
  })

  test('evicts the oldest used until the cumulated size is within the budget', async ({
    assert,
  }) => {
    const { cache, get, loads } = cacheOf(8, 100)
    await get('a', 40)
    await get('b', 40)
    await get('a', 40) // `a` used last: `b` is now the oldest.
    await get('c', 30)
    assert.deepEqual(cache.keys(), ['a', 'c'])
    assert.equal(cache.size(), 70)

    await get('d', 60)
    assert.deepEqual(cache.keys(), ['c', 'd'])
    assert.equal(cache.size(), 90)
    await get('b', 40)
    assert.deepEqual(cache.keys(), ['d', 'b'])
    assert.deepEqual(loads, ['a', 'b', 'c', 'd', 'b'])
  })

  test('never keeps a value larger than the budget alone, but still answers it', async ({
    assert,
  }) => {
    const { cache, get } = cacheOf(8, 100)
    await get('small', 20)
    const huge = await get('huge', 101)
    assert.equal(huge.name, 'huge')
    assert.deepEqual(cache.keys(), ['small'])
    assert.equal(cache.size(), 20)
  })

  test('keeps at most maxEntries keys', async ({ assert }) => {
    const { cache, get } = cacheOf(2, 1000)
    await get('a', 1)
    await get('b', 1)
    await get('c', 1)
    assert.deepEqual(cache.keys(), ['b', 'c'])
  })

  test('forgets a failed load, but never a newer load of the same key', async ({ assert }) => {
    const cache = new SizedPromiseCache<Sized>({
      maxEntries: 8,
      maxSize: 100,
      sizeOf: (v) => v.size,
    })
    let fail!: (error: Error) => void
    const failing = cache.get('a', () => new Promise<Sized>((_, reject) => (fail = reject)))
    cache.delete('a')
    const fresh = cache.get('a', async () => ({ name: 'fresh', size: 5 }))
    fail(new Error('gone'))
    await assert.rejects(() => failing, 'gone')
    assert.equal((await fresh).name, 'fresh')
    assert.deepEqual(cache.keys(), ['a'])

    await assert.rejects(() => cache.get('b', async () => Promise.reject(new Error('no'))), 'no')
    assert.deepEqual(cache.keys(), ['a'])
  })
})
