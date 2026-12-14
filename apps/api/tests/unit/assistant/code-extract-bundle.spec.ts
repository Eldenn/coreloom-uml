import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { GRAPHIFY_TESTED_VERSION } from '@coreloom-uml/codemap'
import { test } from '@japa/runner'
import { REPOSITORY_TEMPLATE, repositoryTemplateName } from '#app/assistant/constants/repository'
import {
  codeExtractBundle,
  codeExtractBundleFile,
  codeExtractBundlePath,
} from '#app/assistant/services/code-extract-bundle'
import { nodeInstallCommands } from '#app/shared/sandbox/node-install'

test.group('code extractor bundle', () => {
  test('is the bundle packages/code-extract builds, and is null until it is built', ({
    assert,
  }) => {
    const file = codeExtractBundleFile()
    assert.match(file, /\/packages\/code-extract\/dist\/code-extract\.mjs$/)
    assert.equal(codeExtractBundlePath(), existsSync(file) ? file : null)
  })

  test('names the template after graphify, the bundle hash and the revision', ({ assert }) => {
    const sha = 'abcdef0123456789'.repeat(4)
    const name = repositoryTemplateName(sha)
    const graphify = GRAPHIFY_TESTED_VERSION.replaceAll('.', '-')
    assert.equal(
      name,
      `coreloom-uml-repository-${graphify}-xabcdef012345-r${String(REPOSITORY_TEMPLATE.revision)}`,
    )
    // Another bundle, another template: `Template.exists` never answers for an older one.
    assert.notEqual(repositoryTemplateName(`0${sha.slice(1)}`), name)
  })

  test('hashes the built bundle into its template name', ({ assert }) => {
    const bundle = codeExtractBundle()
    const path = codeExtractBundlePath()
    if (!path) {
      assert.isNull(bundle)
      return
    }
    const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex')
    assert.deepEqual(bundle, {
      folder: dirname(path),
      file: 'code-extract.mjs',
      sha256,
      templateName: repositoryTemplateName(sha256),
    })
  })

  test('installs Node from nodejs.org, checked against its sha256, beside the old one', ({
    assert,
  }) => {
    const commands = nodeInstallCommands(REPOSITORY_TEMPLATE.node)
    const { version, sha256 } = REPOSITORY_TEMPLATE.node
    const archive = `node-v${version}-linux-x64.tar.xz`
    assert.include(commands[0], `https://nodejs.org/dist/v${version}/${archive}`)
    assert.equal(commands[1], `echo "${sha256}  /tmp/${archive}" | sha256sum -c -`)
    assert.include(commands.at(-1), `/opt/node-v${version}/bin/$bin /usr/local/bin/$bin`)
  })
})
