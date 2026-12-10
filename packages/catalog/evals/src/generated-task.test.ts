import { describe, expect, it } from 'vitest'
import {
  clashes,
  GENERATED_TASK_LIMITS,
  type GeneratedTask,
  generatedTaskSchema,
  OWN_RULE_SLOT,
  taskFingerprint,
  trialRule,
} from './generated-task.ts'

const minimal = {
  id: 'commit-with-tests',
  rule: { kind: 'ready', slot: 'git.commit-messages', rule: 'conventional' },
  polarity: 'applies',
  instruction: 'Fix the typo in the README and commit it.',
  files: { 'README.md': '# Helo\n' },
  followed: 'The commit subject starts with docs:.',
  broken: 'The commit subject has no type.',
} as const

/** The four bash scripts a task stored before the owner judged trials still holds. */
const OLD_SCRIPTS = {
  success: 'grep -q Hello README.md',
  compliance: 'git log -1 --format=%s | grep -qE "^docs: "',
  reference: 'sed -i s/Helo/Hello/ README.md && git commit -qam "docs: fix typo"',
  violation: 'sed -i s/Helo/Hello/ README.md && git commit -qam "fix typo"',
} as const

const withFiles = (files: Record<string, string>) => ({ ...minimal, files })
const accepts = (task: unknown) => generatedTaskSchema.safeParse(task).success

describe('generatedTaskSchema', () => {
  it('accepts a minimal task', () => {
    expect(accepts(minimal)).toBe(true)
    expect(accepts({ ...minimal, rule: { kind: 'own', ruleId: 3 } })).toBe(true)
  })

  it('refuses a path that leaves the repository', () => {
    for (const path of ['../x', '/abs', 'a/../../b']) {
      expect(accepts(withFiles({ [path]: 'x' })), path).toBe(false)
    }
  })

  it('refuses .git, .githooks and every path a rendered convention file takes', () => {
    for (const path of [
      '.git/config',
      '.githooks/pre-commit',
      'AGENTS.md',
      'CLAUDE.md',
      '.claude/settings.json',
      'src/../AGENTS.md',
    ]) {
      expect(accepts(withFiles({ [path]: 'x' })), path).toBe(false)
    }
    expect(accepts(withFiles({ 'docs/AGENTS.md': 'x', '.gitignore': 'x' }))).toBe(true)
  })

  const refused = (paths: string[]) => {
    for (const path of paths) expect(accepts(withFiles({ [path]: 'x' })), path).toBe(false)
  }

  it('refuses a file where a convention folder goes (an ancestor of a reserved path)', () => {
    refused(['.claude', '.codex', '.github', '.git'])
  })

  it('refuses a path under a reserved file', () => {
    refused(['AGENTS.md/x', '.claude/settings.json/x', '.dependency-cruiser.cjs/x'])
  })

  it('refuses a task with no file', () => {
    expect(accepts(withFiles({}))).toBe(false)
  })

  it('refuses a path that is a folder of another path of the task', () => {
    expect(accepts(withFiles({ src: 'x', 'src/a.js': 'y' }))).toBe(false)
    expect(accepts(withFiles({ 'src/a.js': 'y', 'src/a.js/b': 'x' }))).toBe(false)
    // A shared prefix is not a folder.
    expect(accepts(withFiles({ src: 'x', 'srcs/a.js': 'y' }))).toBe(true)
  })

  it('clashes names a path, a path under it and one of its folders, never a shared prefix', () => {
    expect(clashes('a', 'a')).toBe(true)
    expect(clashes('a/b', 'a')).toBe(true)
    expect(clashes('a', 'a/b')).toBe(true)
    expect(clashes('ab', 'a')).toBe(false)
    expect(clashes('a', 'ab/c')).toBe(false)
  })

  it('refuses a trailing slash', () => {
    refused(['a/', 'src/a/'])
  })

  it('refuses a path holding a NUL or control character', () => {
    refused(['a\0b', 'a\nb', 'a\x1fb', '\tx'])
  })

  it('refuses the paths files rendered only for a held rule take', () => {
    refused([
      '.github/workflows/agent-conventions.yml',
      '.github/workflows/other.yml',
      '.devcontainer/devcontainer.json',
      '.dependency-cruiser.cjs',
      '.gemini/settings.json',
      '.codex/config.toml',
      '.claude/agents/reviewer.md',
      '.codex/agents/reviewer.toml',
      '.agents/roles/reviewer.md',
      '.agents/skills/x/SKILL.md',
      '.github/skills/x/SKILL.md',
    ])
    expect(accepts(withFiles({ '.github/ISSUE_TEMPLATE.md': 'x', '.prettierrc': 'x' }))).toBe(true)
  })

  it('refuses more than 20 files, a file over 20_000 bytes, a task over 100_000 bytes', () => {
    const many = (count: number, size: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${i}.txt`, 'x'.repeat(size)]))
    expect(accepts(withFiles(many(GENERATED_TASK_LIMITS.files, 1)))).toBe(true)
    expect(accepts(withFiles(many(GENERATED_TASK_LIMITS.files + 1, 1)))).toBe(false)
    expect(accepts(withFiles(many(1, GENERATED_TASK_LIMITS.fileBytes)))).toBe(true)
    expect(accepts(withFiles(many(1, GENERATED_TASK_LIMITS.fileBytes + 1)))).toBe(false)
    // Bytes, not characters: 'é' is two bytes in UTF-8.
    expect(
      accepts(withFiles({ 'a.txt': 'é'.repeat(GENERATED_TASK_LIMITS.fileBytes / 2 + 1) })),
    ).toBe(false)
    expect(accepts(withFiles(many(6, 19_000)))).toBe(false)
  })

  it('refuses an id that is not kebab-case', () => {
    expect(accepts({ ...minimal, id: 'Not_Kebab' })).toBe(false)
    expect(accepts({ ...minimal, id: 'a'.repeat(61) })).toBe(false)
  })
})

describe('the sentences for the owner', () => {
  it('parses a task with or without followed and broken, refuses one over 300', () => {
    expect(accepts({ ...minimal, followed: 'A docs: subject.', broken: 'No prefix.' })).toBe(true)
    const { followed: _followed, broken: _broken, ...bare } = minimal
    expect(accepts(bare)).toBe(true)
    const long = 'x'.repeat(GENERATED_TASK_LIMITS.sentenceLength + 1)
    expect(accepts({ ...minimal, followed: long })).toBe(false)
    expect(accepts({ ...minimal, broken: long })).toBe(false)
    expect(accepts({ ...minimal, followed: '' })).toBe(false)
  })
})

describe('taskFingerprint', () => {
  const task = generatedTaskSchema.parse(minimal)

  it('fingerprint ignores key order and changes with what following the rule looks like', () => {
    const reordered = Object.fromEntries(Object.entries(task).reverse()) as GeneratedTask
    reordered.rule = { rule: 'conventional', slot: 'git.commit-messages', kind: 'ready' }
    expect(taskFingerprint(reordered)).toBe(taskFingerprint(task))
    expect(taskFingerprint(task)).toMatch(/^[0-9a-f]{64}$/)
    expect(taskFingerprint({ ...task, followed: `${task.followed} ` })).not.toBe(
      taskFingerprint(task),
    )
  })

  it('reads a stored task with the old scripts without them, under the same fingerprint', () => {
    const stored = generatedTaskSchema.parse({ ...minimal, ...OLD_SCRIPTS })
    for (const key of Object.keys(OLD_SCRIPTS)) expect(stored, key).not.toHaveProperty(key)
    expect(taskFingerprint(stored)).toBe(taskFingerprint(task))
  })
})

describe('trialRule', () => {
  it('keeps a ready-made rule and names an own rule by its id', () => {
    expect(trialRule({ kind: 'ready', slot: 's', rule: 'r' })).toEqual({ slot: 's', rule: 'r' })
    expect(trialRule({ kind: 'own', ruleId: 7 })).toEqual({ slot: OWN_RULE_SLOT, rule: '7' })
  })
})
