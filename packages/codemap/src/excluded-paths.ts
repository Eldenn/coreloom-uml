/**
 * Paths an importer leaves out of a map by default: tests, generated code and vendored code. They
 * would show as parts of the architecture although nobody wrote them as such.
 *
 * A pattern is one of:
 * - `**\/name/`: a folder of that name at any depth (`**\/tests/`, `**\/node_modules/`);
 * - `name/`: a folder of that name at a package's root, for the names that are also those of real
 *   code inside a package (`build/`, `vendor/`, `coverage/`). A package's root is not knowable
 *   from a graph (no `package.json` there), so this reads "at any depth, but not under a source
 *   folder (`SOURCE_FOLDERS`: `src/`, `app/`, `lib/`, `internal/`, `pkg/`), and not the folder of
 *   a package itself (right under `WORKSPACE_FOLDERS`: `apps/`, `packages/`...)": `apps/api/build/`
 *   and `coverage/` match, `src/vendor/`, `apps/api/app/coverage/` and `packages/build/` do not;
 * - `a/b/` or `/name/`: the folder at that path from the repository root;
 * - a file name, at any depth, where `*` stands for any run of characters but `/` (`*.test.*`,
 *   `*.d.ts`); `**\/` before it changes nothing;
 * - a path from the repository root, with the same `*` (`apps/api/types/*.ts`, `/main.ts`).
 *
 * A leading `/` anchors at the root; `**` anywhere but at the start of `**\/` is refused
 * (`pathPatternProblem`), as are an empty pattern and `/` alone. Patterns are matched as written,
 * case included, in time linear in the path's length times the pattern's: no regular expression
 * is built from them.
 */
export const DEFAULT_EXCLUDED_PATHS = {
  tests: [
    '*.test.*',
    '*.spec.*',
    '*_test.go',
    '*_test.py',
    'test_*.py',
    '**/tests/',
    '**/__tests__/',
    '**/e2e/',
    '**/__mocks__/',
    '**/__fixtures__/',
    'test/',
    'spec/',
    'specs/',
    'fixtures/',
  ],
  generated: [
    '**/.adonisjs/',
    '**/.next/',
    '**/.nuxt/',
    '**/.output/',
    '**/.svelte-kit/',
    '**/.turbo/',
    '**/__generated__/',
    'dist/',
    'build/',
    'coverage/',
    'generated/',
    '*.generated.*',
    '*.gen.*',
    '*.d.ts',
    '*.min.js',
    '*.pb.go',
    '*_pb2.py',
  ],
  vendored: [
    '**/node_modules/',
    '**/bower_components/',
    '**/jspm_packages/',
    '**/.yarn/',
    'vendor/',
    'third_party/',
    'third-party/',
  ],
  /** What tools keep beside the code. */
  tooling: ['**/.git/', '**/graphify-out/'],
} as const

/** Every default pattern, in one list: what an importer leaves out unless told otherwise. */
export const DEFAULT_EXCLUDE: readonly string[] = Object.values(DEFAULT_EXCLUDED_PATHS).flat()

/** Folders that hold a package's source: a `name/` pattern never matches below one. */
export const SOURCE_FOLDERS = ['src', 'app', 'lib', 'internal', 'pkg'] as const

/** Folders that hold packages: the folder right under one is a package, never a `name/` match. */
export const WORKSPACE_FOLDERS = ['apps', 'packages', 'libs', 'services', 'plugins'] as const

export type PathFilter = {
  /** Paths left out. Default: `DEFAULT_EXCLUDE`; pass `[...DEFAULT_EXCLUDE, ...more]` to add. */
  exclude?: readonly string[]
  /** Paths kept although `exclude` matches them (`**\/tests/` keeps the tests). */
  include?: readonly string[]
}

type Pattern =
  | { kind: 'folder-anywhere'; name: string }
  | { kind: 'folder-at-root-of-package'; name: string }
  | { kind: 'folder-path'; path: string }
  | { kind: 'file-name'; glob: string }
  | { kind: 'path'; glob: string }

/** What is wrong with a pattern, or undefined when it is one `matchesPathPattern` reads. */
export function pathPatternProblem(pattern: string): string | undefined {
  const read = readPattern(pattern)
  return typeof read === 'string' ? read : undefined
}

function readPattern(raw: string): Pattern | string {
  let pattern = raw
  let anywhere = false
  if (pattern.startsWith('**/')) {
    anywhere = true
    pattern = pattern.slice(3)
  }
  const anchored = !anywhere && pattern.startsWith('/')
  if (anchored) pattern = pattern.slice(1)
  if (pattern === '' || pattern === '/') return `Empty path pattern: ${JSON.stringify(raw)}`
  if (pattern.includes('**')) {
    return `Path pattern ${JSON.stringify(raw)}: ** is only read at the start, as **/`
  }
  if (pattern.startsWith('/') || pattern.includes('//')) {
    return `Path pattern ${JSON.stringify(raw)} has an empty segment`
  }
  if (pattern.endsWith('/')) {
    const folder = pattern.slice(0, -1)
    if (folder.includes('/') || anchored) {
      if (anywhere) return `Path pattern ${JSON.stringify(raw)}: **/ takes a folder name only`
      return { kind: 'folder-path', path: pattern }
    }
    return anywhere
      ? { kind: 'folder-anywhere', name: folder }
      : { kind: 'folder-at-root-of-package', name: folder }
  }
  if (pattern.includes('/') || anchored) {
    if (anywhere) return `Path pattern ${JSON.stringify(raw)}: **/ takes a name only`
    return { kind: 'path', glob: pattern }
  }
  return { kind: 'file-name', glob: pattern }
}

/** Whether a repository path is left out by `filter` (by default, by `DEFAULT_EXCLUDE`). */
export function isExcludedPath(path: string, filter: PathFilter = {}): boolean {
  const exclude = filter.exclude ?? DEFAULT_EXCLUDE
  if (!exclude.some((pattern) => matchesPathPattern(path, pattern))) return false
  return !(filter.include ?? []).some((pattern) => matchesPathPattern(path, pattern))
}

/**
 * Whether a repository path (`apps/api/tests/a.spec.ts`) matches one pattern (see above). A
 * refused pattern matches nothing.
 */
export function matchesPathPattern(path: string, raw: string): boolean {
  const pattern = readPattern(raw)
  if (typeof pattern === 'string') return false
  // The last segment is the file's own name: folder patterns look at the others.
  const folders = path.split('/').slice(0, -1)
  switch (pattern.kind) {
    case 'folder-anywhere':
      return folders.includes(pattern.name)
    case 'folder-at-root-of-package':
      return folders.some((segment, index) => {
        if (segment !== pattern.name) return false
        const before = folders.slice(0, index)
        const parent = before.at(-1)
        if (parent !== undefined && isOneOf(parent, WORKSPACE_FOLDERS)) return false
        return !before.some((folder) => isOneOf(folder, SOURCE_FOLDERS))
      })
    case 'folder-path':
      return path.startsWith(pattern.path)
    case 'path':
      return matchesGlob(path, pattern.glob)
    case 'file-name':
      return matchesGlob(path.slice(path.lastIndexOf('/') + 1), pattern.glob)
  }
}

function isOneOf(value: string, list: readonly string[]): boolean {
  return list.includes(value)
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
