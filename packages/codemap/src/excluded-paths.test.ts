import { describe, expect, it } from 'vitest'

import {
  DEFAULT_EXCLUDE,
  DEFAULT_EXCLUDED_PATHS,
  isExcludedPath,
  matchesPathPattern,
  pathPatternProblem,
} from './excluded-paths.ts'

describe('isExcludedPath', () => {
  it('leaves out tests, generated code and vendored code by default', () => {
    for (const path of [
      'apps/api/tests/functional/projects.spec.ts',
      'apps/api/app/projects/tests/helpers.ts',
      'packages/codemap/src/graphify.test.ts',
      'apps/web/src/__tests__/page.tsx',
      'apps/web/e2e/login.ts',
      'packages/codemap/fixtures/frameworks/src/server.ts',
      'cmd/server/main_test.go',
      'tools/test_parse.py',
      'apps/api/.adonisjs/client/registry/index.ts',
      'apps/api/build/bin/server.js',
      'packages/catalog/dist/index.js',
      'coverage/lcov-report/index.js',
      'src/api.generated.ts',
      'apps/api/types/env.d.ts',
      'proto/user.pb.go',
      'vendor/github.com/lib/pq/conn.go',
      'third_party/zlib/zlib.c',
      'node_modules/zod/index.js',
      'apps/web/src/node_modules/x/index.js',
      'graphify-out/cache/a.ts',
    ]) {
      expect(isExcludedPath(path), path).toBe(true)
    }
  })

  it('keeps the code itself, folders named like build output inside a package included', () => {
    for (const path of [
      'apps/api/app/projects/controllers/projects-controller.ts',
      'apps/api/start/routes.ts',
      'apps/web/src/lib/test-utils-free.ts',
      'src/contest/entries.ts',
      'src/testing.ts',
      'apps/api/app/build-info.ts',
      'src/tests.ts',
      // What a folder name read at any depth used to drop.
      'packages/build/src/index.ts',
      'apps/api/app/coverage/models/policy.ts',
      'apps/api/app/specs/models/spec.ts',
      'apps/api/app/fixtures/x.ts',
      'src/vendor/payments.ts',
      'src/generated/ok.ts',
      'internal/build/version.go',
      'pkg/vendor/client.go',
      'lib/dist/index.ts',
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
    expect(isExcludedPath(spec, { include: ['**/tests/'] })).toBe(false)
    expect(isExcludedPath(spec, { exclude: [] })).toBe(false)
    expect(isExcludedPath(spec, { exclude: DEFAULT_EXCLUDED_PATHS.generated })).toBe(false)
  })
})

describe('matchesPathPattern', () => {
  it('reads folder names at any depth or at a package root, folder paths, file names, paths', () => {
    expect(matchesPathPattern('a/tests/b.ts', '**/tests/')).toBe(true)
    expect(matchesPathPattern('src/a/tests/b.ts', '**/tests/')).toBe(true)
    // The last segment is the file: a file called `tests` is no folder.
    expect(matchesPathPattern('a/tests', '**/tests/')).toBe(false)
    expect(matchesPathPattern('a/build/b.js', 'build/')).toBe(true)
    expect(matchesPathPattern('a/src/build/b.ts', 'build/')).toBe(false)
    expect(matchesPathPattern('packages/build/b.ts', 'build/')).toBe(false)
    expect(matchesPathPattern('packages/x/build/b.js', 'build/')).toBe(true)
    expect(matchesPathPattern('apps/web/src/ui/a.tsx', 'apps/web/src/ui/')).toBe(true)
    expect(matchesPathPattern('x/apps/web/src/ui/a.tsx', 'apps/web/src/ui/')).toBe(false)
    expect(matchesPathPattern('a/b.test.ts', '*.test.*')).toBe(true)
    expect(matchesPathPattern('a/b.test.ts', '**/*.test.*')).toBe(true)
    expect(matchesPathPattern('a.test/b.ts', '*.test.*')).toBe(false)
    expect(matchesPathPattern('apps/api/types/env.ts', 'apps/api/types/*.ts')).toBe(true)
    // `*` stops at `/`.
    expect(matchesPathPattern('apps/api/types/deep/env.ts', 'apps/api/types/*.ts')).toBe(false)
    expect(matchesPathPattern('Tests/a.ts', '**/tests/')).toBe(false)
  })

  it('anchors a leading / at the root, and refuses empty patterns and ** elsewhere', () => {
    expect(matchesPathPattern('tests/a.ts', '/tests/')).toBe(true)
    expect(matchesPathPattern('x/tests/a.ts', '/tests/')).toBe(false)
    expect(matchesPathPattern('main.ts', '/main.ts')).toBe(true)
    expect(matchesPathPattern('src/main.ts', '/main.ts')).toBe(false)
    for (const pattern of ['', '/', 'src/**', 'a/**/b.ts', '**/a/b/', '//x', '**/']) {
      expect(matchesPathPattern('src/a/b.ts', pattern), pattern).toBe(false)
      expect(pathPatternProblem(pattern), pattern).toBeTypeOf('string')
    }
    for (const pattern of DEFAULT_EXCLUDE) {
      expect(pathPatternProblem(pattern), pattern).toBeUndefined()
    }
  })

  it('stays fast on a hostile pattern', () => {
    const path = `${'a'.repeat(1000)}b`
    const started = performance.now()
    expect(matchesPathPattern(path, `${'*a'.repeat(50)}*c`)).toBe(false)
    expect(performance.now() - started).toBeLessThan(200)
  })
})
