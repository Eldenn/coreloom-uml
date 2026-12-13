/**
 * Paths an importer leaves out of a map by default: tests, generated code and vendored code. They
 * would show as parts of the architecture although nobody wrote them as such.
 *
 * A pattern is one of:
 * - `name/`: a folder of that name, wherever it is (`tests/`, `node_modules/`);
 * - `a/b/`: the folder at that path from the repository root (`apps/web/src/components/ui/`);
 * - a file name, where `*` stands for any run of characters but `/` (`*.test.*`, `*.d.ts`);
 * - a path from the repository root, with the same `*` (`apps/api/types/*.ts`).
 *
 * Patterns are matched as written, case included, in time linear in the path's length times the
 * pattern's: no regular expression is built from them.
 */
export const DEFAULT_EXCLUDED_PATHS = {
  tests: [
    '*.test.*',
    '*.spec.*',
    '*_test.go',
    '*_test.py',
    'test_*.py',
    'test/',
    'tests/',
    '__tests__/',
    'spec/',
    'specs/',
    'e2e/',
    '__mocks__/',
    'fixtures/',
    '__fixtures__/',
  ],
  generated: [
    '.adonisjs/',
    'dist/',
    'build/',
    'coverage/',
    '.next/',
    '.nuxt/',
    '.output/',
    '.svelte-kit/',
    '.turbo/',
    'generated/',
    '__generated__/',
    '*.generated.*',
    '*.gen.*',
    '*.d.ts',
    '*.min.js',
    '*.pb.go',
    '*_pb2.py',
  ],
  vendored: [
    'node_modules/',
    'vendor/',
    'third_party/',
    'third-party/',
    'bower_components/',
    'jspm_packages/',
    '.yarn/',
  ],
} as const

/** Every default pattern, in one list: what an importer leaves out unless told otherwise. */
export const DEFAULT_EXCLUDE: readonly string[] = Object.values(DEFAULT_EXCLUDED_PATHS).flat()

export type PathFilter = {
  /** Paths left out. Default: `DEFAULT_EXCLUDE`; pass `[...DEFAULT_EXCLUDE, ...more]` to add. */
  exclude?: readonly string[]
  /** Paths kept although `exclude` matches them (`tests/` keeps the tests). */
  include?: readonly string[]
}

/** Whether a repository path is left out by `filter` (by default, by `DEFAULT_EXCLUDE`). */
export function isExcludedPath(path: string, filter: PathFilter = {}): boolean {
  const exclude = filter.exclude ?? DEFAULT_EXCLUDE
  if (!exclude.some((pattern) => matchesPathPattern(path, pattern))) return false
  return !(filter.include ?? []).some((pattern) => matchesPathPattern(path, pattern))
}

/** Whether a repository path (`apps/api/tests/a.spec.ts`) matches one pattern (see above). */
export function matchesPathPattern(path: string, pattern: string): boolean {
  if (pattern === '' || pattern === '/') return false
  if (pattern.endsWith('/')) {
    const folder = pattern.slice(0, -1)
    if (folder.includes('/')) return path.startsWith(pattern)
    // A folder name: any segment but the last, which is the file's own name.
    return path.split('/').slice(0, -1).includes(folder)
  }
  if (pattern.includes('/')) return matchesGlob(path, pattern)
  return matchesGlob(path.slice(path.lastIndexOf('/') + 1), pattern)
}

/**
 * `*` matches any run of characters but `/`; everything else matches itself. The classic two
 * pointer walk that goes back to the last `*` on a mismatch: no backtracking blow-up.
 */
function matchesGlob(text: string, pattern: string): boolean {
  let t = 0
  let p = 0
  let star = -1
  let resume = 0
  while (t < text.length) {
    if (p < pattern.length && pattern[p] === '*') {
      star = p
      p += 1
      resume = t
    } else if (p < pattern.length && pattern[p] === text[t]) {
      p += 1
      t += 1
    } else if (star !== -1 && text[resume] !== '/') {
      p = star + 1
      resume += 1
      t = resume
    } else {
      return false
    }
  }
  while (p < pattern.length && pattern[p] === '*') p += 1
  return p === pattern.length
}
