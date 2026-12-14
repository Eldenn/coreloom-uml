import { createHmac, hkdfSync } from 'node:crypto'
import type { CodeMap } from '@coreloom-uml/codemap'
import { test } from '@japa/runner'
import { CONTENT_HASH_KEY_PURPOSE } from '#app/code-maps/constants/code-map'
import { keyContentHashes } from '#app/code-maps/services/content-hash-key'
import { appKey } from '#config/app'

const FILE = 'apps/api/app/x.ts'

function mapWith(contentHash?: string): CodeMap {
  return {
    header: { version: 2, extractor: { name: 'x', version: '1' }, nodeCount: 2, edgeCount: 0 },
    nodes: [
      {
        key: FILE,
        name: 'x.ts',
        kind: 'file',
        path: FILE,
        ...(contentHash ? { contentHash } : {}),
      },
      { key: 'apps/api/app/y.ts', name: 'y.ts', kind: 'file', path: 'apps/api/app/y.ts' },
    ],
    edges: [],
  }
}

test.group('content hashes keyed per project', () => {
  test('is HMAC-SHA256 of the sent hash, keyed by HKDF of APP_KEY and the project', ({
    assert,
  }) => {
    const sent = 'a'.repeat(64)
    const key = Buffer.from(
      hkdfSync('sha256', appKey.release(), Buffer.alloc(0), `${CONTENT_HASH_KEY_PURPOSE}7`, 32),
    )
    const expected = createHmac('sha256', key).update(sent).digest('hex')
    assert.equal(keyContentHashes(7, mapWith(sent)).nodes[0]?.contentHash, expected)
  })

  test('same hash and project, same result; another project, another; never the one sent', ({
    assert,
  }) => {
    const sent = 'b'.repeat(64)
    const hashIn = (projectId: number) =>
      keyContentHashes(projectId, mapWith(sent)).nodes[0]?.contentHash
    assert.equal(hashIn(1), hashIn(1))
    assert.notEqual(hashIn(1), hashIn(2))
    assert.notEqual(hashIn(1), sent)
    assert.match(hashIn(1) ?? '', /^[0-9a-f]{64}$/)
  })

  test('leaves nodes without a hash, and a map without any, as they are', ({ assert }) => {
    const keyed = keyContentHashes(1, mapWith('c'.repeat(64)))
    assert.notProperty(keyed.nodes[1] ?? {}, 'contentHash')
    const plain = mapWith()
    assert.strictEqual(keyContentHashes(1, plain), plain)
  })
})
