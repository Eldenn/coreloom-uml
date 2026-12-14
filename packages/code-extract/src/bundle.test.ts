import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { parseCodeMap } from '@coreloom-uml/codemap'
import { build, type Options } from 'tsup'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import config from '../tsup.config.ts'
import { ADONIS_FIXTURE } from './test-fixtures.ts'

/**
 * The bundle the sandbox runs (`dist/code-extract.mjs`), built here from `tsup.config.ts` into a
 * folder of the test's own (so a build running beside it is never disturbed): it reads no
 * environment variable but `NODE_ENV`, and it maps the fixture the way the TypeScript source does.
 */

const GRAPH = join(import.meta.dirname, '..', '..', 'codemap', 'fixtures', 'adonis-graph.json')
let folder: string
let BUNDLE: string

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'code-extract-bundle-'))
  BUNDLE = join(folder, 'code-extract.mjs')
  await build({ ...(config as Options), config: false, silent: true, outDir: folder })
}, 60_000)

afterAll(async () => {
  await rm(folder, { recursive: true, force: true })
})

describe('the sandbox bundle', () => {
  it('reads no environment variable but NODE_ENV', async () => {
    const code = await readFile(BUNDLE, 'utf8')
    const reads = code.match(/process\s*(?:\.\s*env|\[\s*['"`]env['"`]\s*\])[^;,)}\s]*/g) ?? []
    expect(reads.filter((read) => read.replace(/\s/g, '') !== 'process.env.NODE_ENV')).toEqual([])
    expect(code).not.toMatch(/\bDeno\.env\b|\bBun\.env\b/)
  })

  it('maps the fixture from its arguments, prints nothing and writes the map gzipped', async () => {
    const work = await mkdtemp(join(tmpdir(), 'code-extract-map-'))
    try {
      const out = join(work, 'map.json.gz')
      const { stdout, stderr } = await promisify(execFile)(
        process.execPath,
        [BUNDLE, ADONIS_FIXTURE, GRAPH, out],
        { env: {} },
      )
      expect(stdout + stderr).toBe('')
      const parsed = parseCodeMap(JSON.parse(gunzipSync(await readFile(out)).toString('utf8')))
      expect(parsed.ok).toBe(true)
      const routes = parsed.ok ? parsed.map.nodes.filter((node) => node.kind === 'route') : []
      expect(routes.length).toBeGreaterThan(200)
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  })

  it('answers 64 to wrong arguments and 2 to a graph it cannot read', async () => {
    const run = (args: string[]) =>
      promisify(execFile)(process.execPath, [BUNDLE, ...args], { env: {} }).then(
        () => 0,
        (error: { code?: number }) => error.code,
      )
    expect(await run([ADONIS_FIXTURE])).toBe(64)
    expect(await run([ADONIS_FIXTURE, join(ADONIS_FIXTURE, 'missing.json'), '/dev/null'])).toBe(2)
  })

  it('never writes through a map file already there (a link to elsewhere included)', async () => {
    const work = await mkdtemp(join(tmpdir(), 'code-extract-wx-'))
    try {
      const target = join(work, 'elsewhere.txt')
      await writeFile(target, 'kept')
      const out = join(work, 'map.json.gz')
      await symlink(target, out)
      const code = await promisify(execFile)(
        process.execPath,
        [BUNDLE, ADONIS_FIXTURE, GRAPH, out],
        { env: {} },
      ).then(
        () => 0,
        (error: { code?: number }) => error.code,
      )
      expect(code).toBe(2)
      expect(await readFile(target, 'utf8')).toBe('kept')
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  })
})
