import { existsSync } from 'node:fs'
import { test } from '@japa/runner'
import {
  codeExtractBundleFile,
  codeExtractBundlePath,
} from '#app/assistant/services/code-extract-bundle'

test.group('code extractor bundle', () => {
  test('is the bundle packages/code-extract builds, and is null until it is built', ({
    assert,
  }) => {
    const file = codeExtractBundleFile()
    assert.match(file, /\/packages\/code-extract\/dist\/code-extract\.mjs$/)
    assert.equal(codeExtractBundlePath(), existsSync(file) ? file : null)
  })
})
