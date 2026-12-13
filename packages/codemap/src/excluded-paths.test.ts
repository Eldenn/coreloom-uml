import { describe, expect, it } from 'vitest'

import {
  DEFAULT_EXCLUDE,
  DEFAULT_EXCLUDED_PATHS,
  isExcludedPath,
  matchesPathPattern,
} from './excluded-paths.ts'

describe('isExcludedPath', () => {
  it('leaves out tests, generated code and vendored code by default', () => {
    for (const path of [
      'apps/api/tests/functional/projects.spec.ts',
      'packages/codemap/src/graphify.test.ts',
      'apps/web/src/__tests__/page.tsx',
      'apps/web/e2e/login.ts',
      'packages/codemap/fixtures/frameworks/src/server.ts',
      'cmd/server/main_test.go',
      'tools/test_parse.py',
      'apps/api/.adonisjs/client/registry/index.ts',
      'apps/api/build/bin/server.js',
      'packages/catalog/dist/index.js',
      'src/api.generated.ts',
      'apps/api/types/env.d.ts',
      'proto/user.pb.go',
      'vendor/github.com/lib/pq/conn.go',
      'third_party/zlib/zlib.c',
      'node_modules/zod/index.js',
    ]) {
      expect(isExcludedPath(path), path).toBe(true)
    }
  })

  it('keeps the code itself', () => {
    for (const path of [
      'apps/api/app/projects/controllers/projects-controller.ts',
      'apps/api/start/routes.ts',
      'apps/web/src/lib/test-utils-free.ts',
      'src/contest/entries.ts',
      'src/testing.ts',
      'apps/api/app/build-info.ts',
      'src/tests.ts',
    ]) {
      expect(isExcludedPath(path), path).toBe(false)
    }
  })

  it('takes other patterns, and keeps what include names', () => {
    const shadcn = 'apps/web/src/components/ui/button.tsx'
    expect(isExcludedPath(shadcn)).toBe(false)
    expect(
      isExcludedPath(shadcn, { exclude: [...DEFAULT_EXCLUDE, 'apps/web/src/components/ui/'] }),
    ).toBe(true)
    const spec = 'apps/api/tests/unit/a.spec.ts'
    expect(isExcludedPath(spec, { include: ['tests/'] })).toBe(false)
    expect(isExcludedPath(spec, { exclude: [] })).toBe(false)
    expect(isExcludedPath(spec, { exclude: DEFAULT_EXCLUDED_PATHS.generated })).toBe(false)
  })
})

describe('matchesPathPattern', () => {
  it('reads folder names, folder paths, file names and paths', () => {
    expect(matchesPathPattern('a/tests/b.ts', 'tests/')).toBe(true)
    // The last segment is the file: a file called `tests` is no folder.
    expect(matchesPathPattern('a/tests', 'tests/')).toBe(false)
    expect(matchesPathPattern('apps/web/src/ui/a.tsx', 'apps/web/src/ui/')).toBe(true)
    expect(matchesPathPattern('x/apps/web/src/ui/a.tsx', 'apps/web/src/ui/')).toBe(false)
    expect(matchesPathPattern('a/b.test.ts', '*.test.*')).toBe(true)
    expect(matchesPathPattern('a.test/b.ts', '*.test.*')).toBe(false)
    expect(matchesPathPattern('apps/api/types/env.ts', 'apps/api/types/*.ts')).toBe(true)
    // `*` stops at `/`.
    expect(matchesPathPattern('apps/api/types/deep/env.ts', 'apps/api/types/*.ts')).toBe(false)
    expect(matchesPathPattern('Tests/a.ts', 'tests/')).toBe(false)
    expect(matchesPathPattern('a.ts', '')).toBe(false)
    expect(matchesPathPattern('a.ts', '/')).toBe(false)
  })

  it('stays fast on a hostile pattern', () => {
    const path = `${'a'.repeat(1000)}b`
    const started = performance.now()
    expect(matchesPathPattern(path, `${'*a'.repeat(50)}*c`)).toBe(false)
    expect(performance.now() - started).toBeLessThan(200)
  })
})
