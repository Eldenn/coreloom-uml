import { test } from '@japa/runner'
import { nodeUnder, normalizedPath } from '#app/requirement-verdicts/services/requirement-status'

test.group('Requirement status - paths', () => {
  test('reads a folder with or without its trailing slash', ({ assert }) => {
    assert.equal(normalizedPath('src/a/'), 'src/a')
    assert.equal(normalizedPath('src/a'), 'src/a')
    assert.isTrue(nodeUnder({ kind: 'function', path: 'src/a/x.ts' }, [normalizedPath('src/a/')]))
    assert.isTrue(nodeUnder({ kind: 'function', path: 'src/a/x.ts' }, [normalizedPath('src/a')]))
  })

  test('matches a path equal to the node’s or above it, never a sibling sharing a prefix', ({
    assert,
  }) => {
    assert.isTrue(nodeUnder({ kind: 'file', path: 'src/a' }, ['src/a']))
    assert.isTrue(nodeUnder({ kind: 'function', path: 'src/a/b/c.ts' }, ['src/a']))
    assert.isFalse(nodeUnder({ kind: 'function', path: 'src/ab/c.ts' }, ['src/a']))
    assert.isFalse(nodeUnder({ kind: 'function', path: 'src/a' }, ['src/ab']))
    assert.isFalse(nodeUnder({ kind: 'function', path: 'src/a/c.ts' }, ['src/a/c']))
  })

  test('matches a module whose folder holds the path asked, and no other kind', ({ assert }) => {
    assert.isTrue(nodeUnder({ kind: 'module', path: 'src/a' }, ['src/a/new-file.ts']))
    assert.isTrue(nodeUnder({ kind: 'domain', path: 'src/a' }, ['src/a/b/']))
    assert.isFalse(nodeUnder({ kind: 'module', path: 'src/a' }, ['src/ab/new-file.ts']))
    assert.isFalse(nodeUnder({ kind: 'file', path: 'src/a' }, ['src/a/new-file.ts']))
  })

  test('never matches a node without a path', ({ assert }) => {
    assert.isFalse(nodeUnder({ kind: 'module' }, ['src']))
    assert.isFalse(nodeUnder({ kind: 'function' }, ['']))
  })
})
