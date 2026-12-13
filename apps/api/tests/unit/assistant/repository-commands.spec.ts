import { execFile } from 'node:child_process'
import {
  access,
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { GRAPHIFY_TESTED_VERSION, importGraphify, parseCodeMap } from '@coreloom-uml/codemap'
import { test } from '@japa/runner'
import { REPOSITORY_SANDBOX, REPOSITORY_TOOL_LIMITS } from '#app/assistant/constants/repository'
import {
  CLONE,
  CLONE_AT,
  cloneCredential,
  cloneKillSeconds,
  cloneSecretFile,
  EXTRACT,
  EXTRACTOR_NODE,
  extractFile,
  extractKillSeconds,
  GIT_BLAME,
  GIT_LOG,
  GIT_SHOW,
  LIST,
  MAP,
  MAP_EXIT,
  mapFile,
  READ,
  READ_FILE,
  SEARCH,
  SHELL,
  STOP_TERMINAL,
  TERMINAL,
} from '#app/assistant/services/repository-commands'
import { GITHUB_IMPORT_LIMITS } from '#app/code-maps/constants/code-map'
import { GITHUB_SOURCE_LIMITS } from '#app/github/constants/github'

/**
 * The fixed command lines of a repository sandbox, run here with this machine's bash and git on
 * a temporary folder: what they answer is what the API reads back from a sandbox. The clone
 * reads a local repository, which the sandbox's git refuses (https only): the test allows the
 * `file` protocol the same way a token is passed, through `GIT_CONFIG_*`.
 */

let root = ''
let base = ''
let firstCommit = ''

/** What the API gives a clone it waits a minute for. */
const KILL_AFTER = cloneKillSeconds(60_000)

const allowFile = {
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'protocol.file.allow',
  GIT_CONFIG_VALUE_0: 'always',
}

function sh(line: string, env: Record<string, string>) {
  return new Promise<{ exitCode: number; stdout: string }>((resolve) => {
    execFile(
      '/bin/bash',
      ['-c', line],
      {
        env: { PATH: process.env.PATH ?? '', REPO_ROOT: root, ...KILL_AFTER, ...env },
        maxBuffer: 1 << 26,
      },
      (error, stdout) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0
        resolve({ exitCode: code, stdout })
      },
    )
  })
}

async function git(cwd: string, ...args: string[]) {
  const { stdout } = await promisify(execFile)('git', args, {
    cwd,
    env: {
      PATH: process.env.PATH ?? '',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'Ada',
      GIT_AUTHOR_EMAIL: 'ada@example.com',
      GIT_COMMITTER_NAME: 'Ada',
      GIT_COMMITTER_EMAIL: 'ada@example.com',
    },
  })
  return stdout.trim()
}

test.group('repository sandbox command lines', (group) => {
  group.setup(async () => {
    base = await mkdtemp(join(tmpdir(), 'repository-commands-'))
    const source = join(base, 'source')
    await mkdir(join(source, 'src', 'deep', 'deeper'), { recursive: true })
    await git(base, 'init', '--quiet', '--initial-branch=main', source)
    await writeFile(join(source, 'README.md'), 'Shop\n')
    await writeFile(join(source, 'src', 'orders.ts'), 'line 1 placeOrder\n')
    await git(source, 'add', '.')
    await git(source, 'commit', '--quiet', '-m', 'First orders')
    firstCommit = await git(source, 'rev-parse', 'HEAD')
    await writeFile(
      join(source, 'src', 'orders.ts'),
      `${Array.from({ length: 30 }, (_, n) => `line ${String(n + 1)} placeOrder`).join('\n')}\n`,
    )
    await writeFile(join(source, 'src', 'deep', 'deeper', 'far.ts'), 'far\n')
    await writeFile(join(source, 'src', 'logo.bin'), Buffer.from([0, 1, 2, 0, 3]))
    await symlink('/etc/passwd', join(source, 'src', 'passwd'))
    await git(source, 'add', '.')
    await git(source, 'commit', '--quiet', '-m', 'More orders')
    root = join(base, 'repo')
    const cloned = await sh(CLONE, {
      REPO_URL: `file://${source}`,
      REPO_BRANCH: '',
      ...allowFile,
    })
    if (cloned.exitCode !== 0) throw new Error(`CLONE failed (${String(cloned.exitCode)})`)
    if (!/^[0-9a-f]{40}$/.test(cloned.stdout.trim())) throw new Error('CLONE gave no commit')
    return () => rm(base, { recursive: true, force: true })
  })

  test('CLONE writes no credential and checks out symbolic links as files', async ({ assert }) => {
    const config = await readFile(`${root}.git/config`, 'utf8')
    assert.notInclude(config, 'extraheader')
    assert.notInclude(config, 'protocol.file')
    const link = await sh(READ, { READ_PATH: 'src/passwd', READ_FROM: '1', READ_TO: '2' })
    assert.equal(link.stdout.trim(), '0\n/etc/passwd')
  })

  test('CLONE_AT holds the files of one commit, READ_FILE gives a whole text file', async ({
    assert,
  }) => {
    const saved = root
    root = join(base, 'at-commit')
    try {
      const fetched = await sh(CLONE_AT, {
        REPO_URL: `file://${join(base, 'source')}`,
        REPO_COMMIT: firstCommit,
        ...allowFile,
      })
      assert.equal(fetched.exitCode, 0)
      assert.equal(fetched.stdout.trim(), firstCommit)
      // The first commit's file, not the branch's: one line, and no later file.
      const orders = await sh(READ_FILE, { READ_PATH: 'src/orders.ts' })
      assert.deepEqual(orders, { exitCode: 0, stdout: 'line 1 placeOrder\n' })
      assert.notEqual((await sh(READ_FILE, { READ_PATH: 'src/logo.bin' })).exitCode, 0)
      assert.equal(await git(root, 'rev-list', '--count', 'HEAD'), '1')
      assert.notInclude(await readFile(`${root}.git/config`, 'utf8'), 'protocol.file')

      // A missing file, a folder, a path out of the repository or into its Git folder.
      for (const path of ['src/none.ts', 'src', '../source/README.md', '.git', '/etc/passwd']) {
        const refused = await sh(READ_FILE, { READ_PATH: path })
        assert.notEqual(refused.exitCode, 0, path)
        assert.equal(refused.stdout, '', path)
      }
      // A commit the repository does not hold, a shortened one, a branch name.
      for (const commit of ['0'.repeat(40), firstCommit.slice(0, 10), 'main; id']) {
        const unknown = await sh(CLONE_AT, {
          REPO_URL: `file://${join(base, 'source')}`,
          REPO_COMMIT: commit,
          ...allowFile,
        })
        assert.equal(unknown.exitCode, 1, commit)
      }
    } finally {
      root = saved
    }
  })

  test('READ_FILE gives one byte more than a file may be, so a larger one is told', async ({
    assert,
  }) => {
    await writeFile(join(root, 'large.txt'), 'x'.repeat(GITHUB_SOURCE_LIMITS.fileBytes + 500))
    const large = await sh(READ_FILE, { READ_PATH: 'large.txt' })
    assert.equal(large.exitCode, 0)
    assert.lengthOf(large.stdout, GITHUB_SOURCE_LIMITS.fileBytes + 1)
    await rm(join(root, 'large.txt'))
  })

  test('SHELL runs the model’s command from the clone and answers its exit code', async ({
    assert,
  }) => {
    const counted = await sh(SHELL, { SHELL_COMMAND: 'pwd; ls src | wc -l; echo oops >&2; exit 7' })
    assert.equal(counted.exitCode, 7)
    assert.include(counted.stdout, `${root}\n`)
    assert.include(counted.stdout, 'oops')
    // The command is data for the shell that starts it: quotes and substitutions run inside only.
    const quoted = await sh(SHELL, { SHELL_COMMAND: `echo "a'b" '$(echo c)' $(echo d); true` })
    assert.deepEqual(quoted, { exitCode: 0, stdout: `a'b $(echo c) d\n` })
    const long = await sh(SHELL, { SHELL_COMMAND: 'head -c 100000 /dev/zero | tr "\\0" x' })
    assert.lengthOf(long.stdout, REPOSITORY_SANDBOX.outputMaxBytes)
  })

  test('TERMINAL keeps its folder, and STOP_TERMINAL stops what it runs', async ({ assert }) => {
    const quoted = await sh(TERMINAL, { SHELL_COMMAND: `cd src && echo "a'b" '$(echo c)'; exit 4` })
    assert.deepEqual(quoted, { exitCode: 4, stdout: `a'b $(echo c)\n` })
    assert.deepEqual(await sh(TERMINAL, { SHELL_COMMAND: 'pwd' }), {
      exitCode: 0,
      stdout: `${join(root, 'src')}\n`,
    })
    await sh(TERMINAL, { SHELL_COMMAND: 'cd ..' })

    const started = performance.now()
    const running = sh(TERMINAL, { SHELL_COMMAND: 'echo up; sleep 20 & sleep 20; echo never' })
    await new Promise((resolve) => setTimeout(resolve, 500))
    await sh(STOP_TERMINAL, {})
    const stopped = await running
    assert.isBelow(performance.now() - started, 5000)
    assert.equal(stopped.stdout, 'up\n')
    assert.notEqual(stopped.exitCode, 0)
    // Stopping when nothing runs is no error.
    assert.equal((await sh(STOP_TERMINAL, {})).exitCode, 0)
  })

  test('CLONE refuses an unknown branch and a repository it cannot reach', async ({ assert }) => {
    const saved = root
    root = join(base, 'other')
    const branch = await sh(CLONE, {
      REPO_URL: `file://${join(base, 'source')}`,
      REPO_BRANCH: 'nope',
      ...allowFile,
    })
    assert.equal(branch.exitCode, 1)
    // Without the test's allowance, the sandbox's git takes https only.
    const local = await sh(CLONE, { REPO_URL: `file://${join(base, 'source')}`, REPO_BRANCH: '' })
    assert.equal(local.exitCode, 1)
    root = saved
  })

  test('LIST answers two levels, folders with a slash, never .git', async ({ assert }) => {
    const top = (await sh(LIST, { LIST_PATH: '' })).stdout.split('\n')
    assert.includeMembers(top, ['README.md', 'src/', 'src/orders.ts', 'src/deep/'])
    assert.notInclude(top, 'src/deep/deeper/')
    assert.notInclude(top, '.git')
    const nested = (await sh(LIST, { LIST_PATH: 'src/deep' })).stdout.split('\n')
    assert.includeMembers(nested, ['deeper/', 'deeper/far.ts'])
    assert.notEqual((await sh(LIST, { LIST_PATH: 'nope' })).exitCode, 0)
  })

  test('READ answers the line count then the lines asked, and refuses a binary file', async ({
    assert,
  }) => {
    const read = await sh(READ, { READ_PATH: 'src/orders.ts', READ_FROM: '3', READ_TO: '4' })
    assert.equal(read.exitCode, 0)
    assert.deepEqual(read.stdout.trim().split('\n'), [
      '30',
      'line 3 placeOrder',
      'line 4 placeOrder',
    ])
    const binary = await sh(READ, { READ_PATH: 'src/logo.bin', READ_FROM: '1', READ_TO: '5' })
    assert.notEqual(binary.exitCode, 0)
    const missing = await sh(READ, { READ_PATH: 'nope.ts', READ_FROM: '1', READ_TO: '5' })
    assert.notEqual(missing.exitCode, 0)
  })

  test('no command reads out of the repository or into .git, by `..` or a symbolic link', async ({
    assert,
  }) => {
    await writeFile(join(root, '..', 'outside.txt'), 'outside\n')
    await symlink(join(root, '..'), join(root, 'up'))
    for (const path of ['../outside.txt', 'src/../../outside.txt', 'up/outside.txt', '.git']) {
      const read = await sh(READ, { READ_PATH: path, READ_FROM: '1', READ_TO: '2' })
      assert.equal(read.exitCode, 3, path)
      assert.equal(read.stdout, '', path)
    }
    assert.equal((await sh(LIST, { LIST_PATH: '..' })).exitCode, 3)
    assert.equal((await sh(LIST, { LIST_PATH: 'up' })).exitCode, 3)
    assert.equal((await sh(SEARCH, { SEARCH_PATH: 'up', SEARCH_QUERY: 'outside' })).exitCode, 3)
    assert.equal((await sh(GIT_LOG, { LOG_PATH: '../' })).exitCode, 3)
    assert.equal(
      (await sh(GIT_BLAME, { BLAME_PATH: 'up/outside.txt', BLAME_FROM: '1', BLAME_TO: '1' }))
        .exitCode,
      3,
    )
    await rm(join(root, 'up'))
  })

  test('the variables are data: a path, a query or a commit never reaches the shell', async ({
    assert,
  }) => {
    const marker = join(root, '..', 'pwned')
    const read = await sh(READ, {
      READ_PATH: `$(touch ${marker})`,
      READ_FROM: '1',
      READ_TO: '2',
    })
    const search = await sh(SEARCH, { SEARCH_PATH: '', SEARCH_QUERY: `"; touch ${marker}; "` })
    const show = await sh(GIT_SHOW, { SHOW_COMMIT: `$(touch ${marker})`, SHOW_PATH: '' })
    assert.notEqual(read.exitCode, 0)
    assert.equal(search.exitCode, 0)
    assert.notEqual(show.exitCode, 0)
    assert.notEqual((await sh('test -e "$M"', { M: marker })).exitCode, 0)
  })

  test('SEARCH answers path:line:text, any case, a few per file, and succeeds on nothing', async ({
    assert,
  }) => {
    const found = (await sh(SEARCH, { SEARCH_PATH: '', SEARCH_QUERY: 'PLACEORDER' })).stdout
      .trim()
      .split('\n')
    assert.lengthOf(found, REPOSITORY_TOOL_LIMITS.searchPerFile)
    assert.equal(found[0], 'src/orders.ts:1:line 1 placeOrder')
    const none = await sh(SEARCH, { SEARCH_PATH: 'src', SEARCH_QUERY: 'kubernetes' })
    assert.equal(none.exitCode, 0)
    assert.equal(none.stdout, '')
    assert.isAtMost(REPOSITORY_SANDBOX.outputMaxBytes, 20_000)
  })

  test('GIT_LOG, GIT_SHOW and GIT_BLAME read the history', async ({ assert }) => {
    const log = (await sh(GIT_LOG, { LOG_PATH: 'src/orders.ts' })).stdout.trim().split('\n')
    assert.lengthOf(log, 2)
    assert.match(log[0], /^[0-9a-f]{7,} \d{4}-\d{2}-\d{2} Ada: More orders$/)
    assert.match(log[1], /First orders$/)

    const show = await sh(GIT_SHOW, { SHOW_COMMIT: firstCommit.slice(0, 10), SHOW_PATH: '' })
    assert.equal(show.exitCode, 0)
    assert.include(show.stdout, `commit ${firstCommit}`)
    assert.include(show.stdout, 'First orders')
    assert.include(show.stdout, '+line 1 placeOrder')
    const unknown = await sh(GIT_SHOW, { SHOW_COMMIT: 'abcdef1234', SHOW_PATH: '' })
    assert.notEqual(unknown.exitCode, 0)

    const blame = await sh(GIT_BLAME, {
      BLAME_PATH: 'src/orders.ts',
      BLAME_FROM: '1',
      BLAME_TO: '2',
    })
    assert.equal(blame.exitCode, 0)
    const blamed = blame.stdout.trim().split('\n')
    assert.lengthOf(blamed, 2)
    assert.include(blamed[0], firstCommit.slice(0, 7))
    assert.include(blamed[0], 'Ada')
    const past = await sh(GIT_BLAME, {
      BLAME_PATH: 'src/orders.ts',
      BLAME_FROM: '99',
      BLAME_TO: '100',
    })
    assert.notEqual(past.exitCode, 0)
  })
})

/**
 * `MAP`, the line a GitHub code map import runs after a one-commit `CLONE`, with the real
 * graphify (the version CI installs is the one the sandbox template pins). Without that version on
 * this machine those cases are skipped; CI fails instead.
 */
test.group('repository sandbox command lines: MAP', (group) => {
  let source = ''
  let hasGraphify = true
  const exists = (path: string) =>
    access(path).then(
      () => true,
      () => false,
    )

  async function cloneInto(name: string) {
    root = join(base, name)
    const cloned = await sh(CLONE, {
      REPO_URL: `file://${source}`,
      REPO_BRANCH: '',
      REPO_DEPTH: '1',
      ...allowFile,
    })
    if (cloned.exitCode !== 0) throw new Error(`CLONE failed (${String(cloned.exitCode)})`)
  }

  group.setup(async () => {
    // Only the version the template pins writes the graph the importer reads.
    hasGraphify = await promisify(execFile)('graphify', ['--version']).then(
      ({ stdout }) => stdout.includes(GRAPHIFY_TESTED_VERSION),
      () => false,
    )
    if (!hasGraphify && process.env.CI) {
      throw new Error(`graphify ${GRAPHIFY_TESTED_VERSION} is not installed`)
    }
    base = await mkdtemp(join(tmpdir(), 'repository-map-'))
    source = join(base, 'source')
    await mkdir(join(source, 'src'), { recursive: true })
    await mkdir(join(source, 'graphify-out'), { recursive: true })
    await git(base, 'init', '--quiet', '--initial-branch=main', source)
    await writeFile(
      join(source, 'src', 'orders.ts'),
      'export function placeOrder(cart: string[]) {\n  return charge(cart)\n}\n\nfunction charge(cart: string[]) {\n  return cart.length\n}\n',
    )
    // A graph committed in the repository is never trusted.
    await writeFile(join(source, 'graphify-out', 'graph.json'), '{"planted":true}')
    await git(source, 'add', '.')
    await git(source, 'commit', '--quiet', '-m', 'Orders')
    await writeFile(join(source, 'README.md'), 'Shop\n')
    await git(source, 'add', '.')
    await git(source, 'commit', '--quiet', '-m', 'Readme')
    return () => rm(base, { recursive: true, force: true })
  })

  test('maps a one-commit clone and leaves only the graph beside it', async ({ assert }) => {
    await cloneInto('mapped')
    assert.equal(await git(root, 'rev-list', '--count', 'HEAD'), '1')

    const mapped = await sh(MAP, { MAP_IGNORE: 'dist/\n', HOME: base })
    assert.equal(mapped.exitCode, 0)
    assert.equal(mapped.stdout, 'main\n')
    assert.isFalse(await exists(join(root, '.git')))
    assert.isFalse(await exists(`${root}.git`))
    assert.equal(await readFile(join(root, '.graphifyignore'), 'utf8'), 'dist/\n')

    const graph: unknown = JSON.parse(gunzipSync(await readFile(mapFile(root))).toString('utf8'))
    assert.notProperty(graph as object, 'planted')
    const imported = importGraphify(graph, {})
    assert.isTrue(imported.ok)
    assert.include(JSON.stringify(imported), 'src/orders.ts')
  }).skip(() => !hasGraphify, 'the pinned graphify is not installed')

  test("keeps the repository's own ignore file", async ({ assert }) => {
    await cloneInto('ignored')
    await writeFile(join(root, '.graphifyignore'), 'vendor/\n')
    const mapped = await sh(MAP, { MAP_IGNORE: 'dist/\n', HOME: base })
    assert.equal(mapped.exitCode, 0)
    assert.equal(await readFile(join(root, '.graphifyignore'), 'utf8'), 'vendor/\n')
  }).skip(() => !hasGraphify, 'the pinned graphify is not installed')

  test('refuses more files than a map takes, before graphify runs', async ({ assert }) => {
    await cloneInto('crowded')
    await mkdir(join(root, 'many'))
    for (let index = 0; index <= GITHUB_IMPORT_LIMITS.maxFiles; index++) {
      await writeFile(join(root, 'many', String(index)), '')
    }
    const mapped = await sh(MAP, { MAP_IGNORE: '', HOME: base })
    assert.equal(mapped.exitCode, MAP_EXIT.tooManyFiles)
    assert.isFalse(await exists(join(root, 'graphify-out')))
  })

  test('answers its own exit code when graphify fails or writes no graph', async ({ assert }) => {
    const bin = join(base, 'bin')
    await mkdir(bin)
    const PATH = `${bin}:${process.env.PATH ?? ''}`

    await cloneInto('broken')
    await writeFile(join(bin, 'graphify'), '#!/bin/sh\nexit 1\n')
    await chmod(join(bin, 'graphify'), 0o755)
    assert.equal((await sh(MAP, { MAP_IGNORE: '', PATH })).exitCode, MAP_EXIT.extraction)

    await cloneInto('empty')
    await writeFile(join(bin, 'graphify'), '#!/bin/sh\nexit 0\n')
    assert.equal((await sh(MAP, { MAP_IGNORE: '', PATH })).exitCode, MAP_EXIT.extraction)
    assert.isFalse(await exists(mapFile(root)))
  })
})

/**
 * `EXTRACT`, the line a GitHub code map import runs after `MAP` when `code-graph` is on, with
 * this machine's bash and Node and the extractor's bundle built from `packages/code-extract`. The
 * clone is a repository made of the extractor's fixture (part of this repository's `apps/api`),
 * and graphify's graph is the one graphify wrote of those files (`packages/codemap/fixtures`),
 * put where `MAP` leaves it.
 */
test.group('repository sandbox command lines: EXTRACT', (group) => {
  const extractPackage = join(
    import.meta.dirname,
    '..',
    '..',
    '..',
    '..',
    '..',
    'packages',
    'code-extract',
  )
  const fixture = join(extractPackage, 'fixtures', 'adonis')
  const graphFixture = join(extractPackage, '..', 'codemap', 'fixtures', 'adonis-graph.json')
  let source = ''
  let bundle = ''
  const exists = (path: string) =>
    access(path).then(
      () => true,
      () => false,
    )
  const run = (env: Record<string, string>) =>
    // The template's Node (`EXTRACTOR_NODE`) is not on this machine: this one stands in for it.
    sh(EXTRACT.replaceAll(EXTRACTOR_NODE, process.execPath), {
      EXTRACTOR_BUNDLE: bundle,
      ...extractKillSeconds(60_000),
      ...env,
    })

  async function cloneWithGraph(name: string) {
    root = join(base, name)
    const cloned = await sh(CLONE, {
      REPO_URL: `file://${source}`,
      REPO_BRANCH: '',
      REPO_DEPTH: '1',
      ...allowFile,
    })
    if (cloned.exitCode !== 0) throw new Error(`CLONE failed (${String(cloned.exitCode)})`)
    await mkdir(join(root, 'graphify-out'))
    await writeFile(join(root, 'graphify-out', 'graph.json'), await readFile(graphFixture))
  }

  group.setup(async () => {
    base = await mkdtemp(join(tmpdir(), 'repository-extract-'))
    source = join(base, 'source')
    await cp(fixture, source, { recursive: true })
    await git(base, 'init', '--quiet', '--initial-branch=main', source)
    await git(source, 'add', '.')
    await git(source, 'commit', '--quiet', '-m', 'Api')
    const out = join(base, 'bundle')
    await promisify(execFile)(
      join(extractPackage, 'node_modules', '.bin', 'tsup'),
      ['--out-dir', out],
      {
        cwd: extractPackage,
      },
    )
    bundle = join(out, 'code-extract.mjs')
    return () => rm(base, { recursive: true, force: true })
  })

  test('writes the merged map of version 2 beside the clone, and prints nothing', async ({
    assert,
  }) => {
    await cloneWithGraph('extracted')
    const extracted = await run({})
    assert.equal(extracted.exitCode, 0)
    assert.equal(extracted.stdout, '')

    const value: unknown = JSON.parse(
      gunzipSync(await readFile(extractFile(root))).toString('utf8'),
    )
    const parsed = parseCodeMap(value)
    assert.isTrue(parsed.ok)
    if (!parsed.ok) return
    assert.equal(parsed.map.header.version, 2)
    assert.equal(parsed.map.header.extractor.name, 'graphify+code-extract')
    const keys = parsed.map.nodes.map((node) => node.key)
    assert.include(keys, 'route:apps/api GET /projects/:id')
    assert.include(keys, 'table:apps/api users')
    assert.isAbove(parsed.map.nodes.filter((node) => node.kind === 'route').length, 200)
  })

  test('answers extractFailed without a graph, or when the extractor fails', async ({ assert }) => {
    await cloneWithGraph('no-graph')
    await rm(join(root, 'graphify-out', 'graph.json'))
    assert.equal((await run({})).exitCode, MAP_EXIT.extractFailed)

    // A graph that is a link out of the clone is never read.
    await symlink(graphFixture, join(root, 'graphify-out', 'graph.json'))
    assert.equal((await run({})).exitCode, MAP_EXIT.extractFailed)
    assert.isFalse(await exists(extractFile(root)))

    await cloneWithGraph('broken-graph')
    await writeFile(join(root, 'graphify-out', 'graph.json'), 'not json')
    assert.equal((await run({})).exitCode, MAP_EXIT.extractFailed)

    await cloneWithGraph('no-bundle')
    assert.equal(
      (await run({ EXTRACTOR_BUNDLE: join(base, 'missing.mjs') })).exitCode,
      MAP_EXIT.extractFailed,
    )
  })

  test('answers extractTimeout when killed, and runs nothing without a time', async ({
    assert,
  }) => {
    await cloneWithGraph('slow')
    const slow = join(base, 'slow.mjs')
    await writeFile(slow, 'setTimeout(() => {}, 60_000)\n')
    const started = Date.now()
    const killed = await run({ EXTRACTOR_BUNDLE: slow, EXTRACT_TIMEOUT: '1' })
    assert.equal(killed.exitCode, MAP_EXIT.extractTimeout)
    assert.isBelow(Date.now() - started, 10_000)

    for (const EXTRACT_TIMEOUT of ['', '1s', '-1']) {
      assert.equal((await run({ EXTRACT_TIMEOUT })).exitCode, MAP_EXIT.extractFailed)
    }
    assert.isFalse(await exists(extractFile(root)))
  })

  test('runs the template Node by its absolute path, and never a graph past its size', async ({
    assert,
  }) => {
    assert.equal(EXTRACTOR_NODE, '/opt/node-v26.3.0/bin/node')
    assert.include(EXTRACT, `env -i PATH="$PATH" ${EXTRACTOR_NODE} --max-old-space-size=`)
    assert.notInclude(EXTRACT, ' node --max-old-space-size=')

    await cloneWithGraph('huge-graph')
    // A sparse file one byte past the limit: the line refuses it before the extractor runs.
    await truncate(
      join(root, 'graphify-out', 'graph.json'),
      GITHUB_IMPORT_LIMITS.extractGraphBytes + 1,
    )
    const spy = join(base, 'never.mjs')
    const ran = join(base, 'never-ran')
    await writeFile(
      spy,
      `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(ran)}, '')\n`,
    )
    assert.equal((await run({ EXTRACTOR_BUNDLE: spy })).exitCode, MAP_EXIT.extractFailed)
    assert.isFalse(await exists(ran))
  })

  test('gives the extractor no environment but PATH', async ({ assert }) => {
    await cloneWithGraph('env')
    const spy = join(base, 'spy.mjs')
    const seen = join(base, 'env.json')
    await writeFile(
      spy,
      `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(seen)}, JSON.stringify(Object.keys(process.env).sort()))\nwriteFileSync(process.argv[4], '')\n`,
    )
    const done = await run({ EXTRACTOR_BUNDLE: spy, GITHUB_TOKEN: 'secret', HOME: base })
    assert.equal(done.exitCode, 0)
    assert.deepEqual(JSON.parse(await readFile(seen, 'utf8')), ['PATH'])
  })
})

/**
 * The credential of `CLONE` and `CLONE_AT`: read from `cloneSecretFile`, removed first thing, and
 * given to the fetching git process only. A `git` placed first on the `PATH` notes, for each git
 * process the lines start, the subcommand and the HTTP header its configuration holds, then runs
 * the real git.
 */
test.group('repository sandbox clone credential', (group) => {
  const TOKEN = 'ghs_witness0123456789abcdefghijklmnopqrstuv'
  let folder = ''
  let source = ''
  let commit = ''
  let notes = ''
  let PATH = ''
  const exists = (path: string) =>
    access(path).then(
      () => true,
      () => false,
    )

  group.setup(async () => {
    folder = await mkdtemp(join(tmpdir(), 'clone-credential-'))
    source = join(folder, 'source')
    await mkdir(source)
    await git(folder, 'init', '--quiet', '--initial-branch=main', source)
    await writeFile(join(source, 'README.md'), 'Shop\n')
    await git(source, 'add', '.')
    await git(source, 'commit', '--quiet', '-m', 'Start')
    commit = await git(source, 'rev-parse', 'HEAD')
    const real = (await promisify(execFile)('/bin/bash', ['-c', 'command -v git'])).stdout.trim()
    const bin = join(folder, 'bin')
    await mkdir(bin)
    notes = join(folder, 'notes')
    await writeFile(
      join(bin, 'git'),
      [
        '#!/bin/bash',
        'sub=other',
        'for a in "$@"; do case "$a" in clone|fetch|init|checkout|rev-parse|remote) sub="$a"; break ;; esac; done',
        // Read from outside any repository: only what the line gave this git, never the
        // configuration of the checkout the tests run in (a CI checkout holds a header of its own).
        `h=$(cd / && "${real}" config --get-all http.https://github.com/.extraheader 2>/dev/null)`,
        `printf "%s %s\\n" "$sub" "\${h:-none}" >> "${notes}"`,
        // Any process of this machine whose command line holds the header's value, this one
        // included: read with builtins, so no process of the check holds it.
        `test -z "$h" || for f in /proc/[0-9]*/cmdline; do mapfile -d "" p < "$f" 2>/dev/null || continue; case "\${p[*]}" in *"$h"*) echo "$f" >> "${notes}.argv" ;; esac; done`,
        `exec "${real}" "$@"`,
        '',
      ].join('\n'),
    )
    await chmod(join(bin, 'git'), 0o755)
    PATH = `${bin}:${process.env.PATH ?? ''}`
    return () => rm(folder, { recursive: true, force: true })
  })

  /** Runs a line as the sandbox would; answers its exit code and what each git process held. */
  async function clone(line: string, name: string, env: Record<string, string>) {
    const at = join(folder, name)
    await rm(notes, { force: true })
    await rm(`${notes}.argv`, { force: true })
    const ran = await new Promise<{ exitCode: number; stdout: string }>((resolve) => {
      execFile(
        '/bin/bash',
        ['-c', line],
        // Outside any repository: the probe reads the configuration of the folder git runs in,
        // and a CI checkout keeps its own header in its `.git/config`.
        {
          cwd: folder,
          env: { PATH, REPO_ROOT: at, REPO_URL: `file://${source}`, ...KILL_AFTER, ...env },
        },
        (error, stdout) =>
          resolve({
            exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
            stdout,
          }),
      )
    })
    const held = (await readFile(notes, 'utf8').catch(() => '')).trim().split('\n')
    const argv = (await readFile(`${notes}.argv`, 'utf8').catch(() => '')).trim()
    return { ...ran, at, held, argv }
  }

  const header = `Authorization: Basic ${cloneCredential(TOKEN)}`

  test('CLONE gives the credential it reads to the clone only, and removes the file', async ({
    assert,
  }) => {
    const at = join(folder, 'private')
    await writeFile(cloneSecretFile(at), cloneCredential(TOKEN))
    const env = { REPO_BRANCH: '', REPO_FILTER: 'blob:none', ...allowFile }
    const cloned = await clone(CLONE, 'private', env)
    assert.equal(cloned.exitCode, 0)
    assert.equal(cloned.stdout.trim(), commit)
    assert.isFalse(await exists(cloneSecretFile(at)))
    // The clone, and only it, held the header, after the `protocol.file.allow` already set.
    assert.deepEqual(cloned.held, [`clone ${header}`, 'remote none', 'rev-parse none'])
    // In git's environment only: no command line held it while git ran.
    assert.equal(cloned.argv, '')
    for (const value of [TOKEN, cloneCredential(TOKEN), header]) {
      assert.notInclude(CLONE, value)
      assert.notInclude(JSON.stringify(env), value)
      assert.notInclude(await readFile(`${at}.git/config`, 'utf8'), value)
    }
  })

  test('CLONE_AT gives the credential it reads to the fetch only, and removes the file', async ({
    assert,
  }) => {
    const at = join(folder, 'private-at')
    await writeFile(cloneSecretFile(at), cloneCredential(TOKEN))
    const fetched = await clone(CLONE_AT, 'private-at', { REPO_COMMIT: commit, ...allowFile })
    assert.equal(fetched.exitCode, 0)
    assert.equal(fetched.stdout.trim(), commit)
    assert.isFalse(await exists(cloneSecretFile(at)))
    assert.deepEqual(fetched.held, [
      'init none',
      `fetch ${header}`,
      'checkout none',
      'rev-parse none',
    ])
    assert.equal(fetched.argv, '')
    assert.notInclude(await readFile(`${at}.git/config`, 'utf8'), cloneCredential(TOKEN))
  })

  test('a public repository is cloned without any credential, and without waiting', async ({
    assert,
  }) => {
    const cloned = await clone(CLONE, 'public', { REPO_BRANCH: '', ...allowFile })
    assert.equal(cloned.exitCode, 0)
    assert.equal(cloned.stdout.trim(), commit)
    assert.isTrue(cloned.held.every((note) => note.endsWith(' none')))
    const fetched = await clone(CLONE_AT, 'public-at', { REPO_COMMIT: commit, ...allowFile })
    assert.equal(fetched.exitCode, 0)
    assert.isTrue(fetched.held.every((note) => note.endsWith(' none')))
  })

  test('a count of GIT_CONFIG_* with a leading zero is read as a decimal', async ({ assert }) => {
    const at = join(folder, 'leading-zero')
    await writeFile(cloneSecretFile(at), cloneCredential(TOKEN))
    // `protocol.file.allow` as the ninth entry, counted as "09" (an octal error in bash).
    const env: Record<string, string> = { REPO_BRANCH: '', GIT_CONFIG_COUNT: '09' }
    for (let n = 0; n < 8; n += 1) {
      env[`GIT_CONFIG_KEY_${String(n)}`] = `coreloom.unused${String(n)}`
      env[`GIT_CONFIG_VALUE_${String(n)}`] = 'x'
    }
    env.GIT_CONFIG_KEY_8 = 'protocol.file.allow'
    env.GIT_CONFIG_VALUE_8 = 'always'
    const cloned = await clone(CLONE, 'leading-zero', env)
    assert.equal(cloned.exitCode, 0)
    assert.deepEqual(cloned.held, [`clone ${header}`, 'rev-parse none'])
    assert.isFalse(await exists(cloneSecretFile(at)))
  })

  test('a clone past its time is killed in the sandbox, git and all, and exits 124', async ({
    assert,
  }) => {
    // A git that hangs on the network part (clone, fetch) and notes its process id.
    const real = (await promisify(execFile)('/bin/bash', ['-c', 'command -v git'])).stdout.trim()
    const bin = join(folder, 'hang-bin')
    await mkdir(bin, { recursive: true })
    const pids = join(folder, 'hang-pids')
    await writeFile(
      join(bin, 'git'),
      [
        '#!/bin/bash',
        `for a in "$@"; do case "$a" in clone|fetch) echo "$$" >> "${pids}"; exec sleep 60 ;; esac; done`,
        `exec "${real}" "$@"`,
        '',
      ].join('\n'),
    )
    await chmod(join(bin, 'git'), 0o755)
    for (const [line, name] of [
      [CLONE, 'hang'],
      [CLONE_AT, 'hang-at'],
    ] as const) {
      await rm(pids, { force: true })
      const at = join(folder, name)
      await writeFile(cloneSecretFile(at), cloneCredential(TOKEN))
      const started = performance.now()
      const ran = await new Promise<number>((resolve) => {
        execFile(
          '/bin/bash',
          ['-c', line],
          {
            env: {
              PATH: `${bin}:${process.env.PATH ?? ''}`,
              REPO_ROOT: at,
              REPO_URL: `file://${source}`,
              REPO_BRANCH: '',
              REPO_COMMIT: commit,
              REPO_TIMEOUT: '1',
              ...allowFile,
            },
          },
          (error) => resolve(error ? (typeof error.code === 'number' ? error.code : -1) : 0),
        )
      })
      assert.equal(ran, 124, name)
      assert.isBelow(performance.now() - started, 10_000, name)
      assert.isFalse(await exists(cloneSecretFile(at)), name)
      // The git that held the header is gone, not left running.
      const [pid] = (await readFile(pids, 'utf8')).trim().split('\n').map(Number)
      assert.isAbove(pid ?? 0, 0, name)
      assert.throws(() => process.kill(pid ?? 0, 0), /ESRCH/, name)
    }
  })

  test('a clone is given no time, or one that is not a number of seconds: nothing runs', async ({
    assert,
  }) => {
    for (const timeout of ['', '1s', '-1']) {
      const at = join(folder, 'no-timeout')
      await writeFile(cloneSecretFile(at), cloneCredential(TOKEN))
      const ran = await clone(CLONE, 'no-timeout', {
        REPO_BRANCH: '',
        ...allowFile,
        REPO_TIMEOUT: timeout,
      })
      assert.equal(ran.exitCode, 1, timeout)
      assert.deepEqual(ran.held, [''], timeout)
      assert.isFalse(await exists(cloneSecretFile(at)), timeout)
    }
    // What the API gives: a little under what it waits, in whole seconds.
    assert.deepEqual(cloneKillSeconds(25_000), { REPO_TIMEOUT: '22' })
    assert.deepEqual(cloneKillSeconds(1_000), { REPO_TIMEOUT: '1' })
  })

  test('a credential that is not base64 is refused, and its file removed all the same', async ({
    assert,
  }) => {
    for (const [line, name] of [
      [CLONE, 'odd'],
      [CLONE_AT, 'odd-at'],
    ] as const) {
      const at = join(folder, name)
      await writeFile(cloneSecretFile(at), 'abc\nhttp.extraheader=x')
      const ran = await clone(line, name, { REPO_BRANCH: '', REPO_COMMIT: commit, ...allowFile })
      assert.equal(ran.exitCode, 1, name)
      assert.isFalse(await exists(cloneSecretFile(at)), name)
      assert.isFalse(await exists(at), name)
    }
  })
})
