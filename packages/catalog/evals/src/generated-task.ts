import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { z } from 'zod'
import {
  AGENTS_FILE,
  CI_WORKFLOW_FILE,
  DEPENDENCY_CRUISER_FILE,
  HOOKS_DIRECTORY,
  type Role,
  SKILL_FOLDERS,
  TARGET_TEMPLATES,
} from '../../src/index.ts'
import { DEVCONTAINER_FILE } from '../../src/render/sandbox.ts'
import { CORELOOM_UML_TOOL } from '../../src/tools.ts'
import { Polarity } from './task.ts'

/**
 * A convention task the assistant designs for one agent configuration: its fixture's files and
 * four bash scripts (two graders, a solution that follows the rule, one that breaks it) instead of
 * the TypeScript functions of the hand-written tasks.
 */
export const GENERATED_TASK_LIMITS = {
  files: 20,
  fileBytes: 20_000,
  taskBytes: 100_000,
  scriptLength: 4_000,
  sentenceLength: 300,
  perConfig: 30,
  perPlan: 8,
} as const

/** The slot an owner's own rule is graded under in a trial, its id as the rule. */
export const OWN_RULE_SLOT = 'own'

export const generatedRuleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ready'), slot: z.string().min(1), rule: z.string().min(1) }),
  z.object({ kind: z.literal('own'), ruleId: z.number().int().positive() }),
])

export type GeneratedRule = z.output<typeof generatedRuleSchema>

/** What every setting and role of a tool is rendered from, set so that each one renders. */
const EVERYTHING_HELD = {
  checks: ['true'],
  otherPackageManagers: ['npm'],
  autonomy: 'agree',
  tools: [CORELOOM_UML_TOOL],
  container: true,
}

/** A role, only to learn where each tool keeps its roles. */
const PROBE_ROLE: Role = {
  slug: 'probe',
  name: 'Probe',
  description: 'Probe.',
  mission: 'Probe.',
  rights: ['read', 'write', 'run-checks', 'commit'],
  scope: [],
  forbidden: [],
  done: { commands: [], text: 'Done.' },
  escalation: null,
  source: null,
  tools: null,
}

/** Every path a tool's template renders (pointer, settings, roles), whatever the rules held. */
const TEMPLATE_PATHS = Object.values(TARGET_TEMPLATES).flatMap((template) => [
  ...(template.pointer ? [template.pointer.path] : []),
  ...[template.settings?.(EVERYTHING_HELD) ?? []].flat().map((file) => file.path),
  ...(template.role?.(PROBE_ROLE, EVERYTHING_HELD).files.map((file) => file.path) ?? []),
])

/**
 * Where the conventions or Git go, never a fixture's file: a file there, a file in its place
 * or a file under it would clash with what the workspace writes. A template's root file is
 * reserved alone, its other files by their top folder (`.claude`, `.codex`...), the gates and
 * skills by their own folder (`.github/workflows`, not `.github`).
 */
const RESERVED_PATHS: readonly string[] = [
  // Git's own folder.
  '.git',
  AGENTS_FILE,
  DEPENDENCY_CRUISER_FILE,
  HOOKS_DIRECTORY,
  posix.dirname(CI_WORKFLOW_FILE),
  posix.dirname(DEVCONTAINER_FILE),
  ...Object.values(SKILL_FOLDERS),
  ...TEMPLATE_PATHS.map((path) => path.split('/')[0] as string),
]

/** Whether `path` is `other`, under it, or one of its folders: both cannot be files at once. */
export const clashes = (path: string, other: string) =>
  path === other || path.startsWith(`${other}/`) || other.startsWith(`${path}/`)

const bytes = (text: string) => new TextEncoder().encode(text).length

/** Why a fixture path cannot be written, or null: it must stay inside the repository. */
function pathProblem(path: string): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses.
  if (/[\x00-\x1f]/.test(path)) return 'path holds a control character'
  if (posix.normalize(path) !== path || path.endsWith('/')) return 'path is not normalized'
  if (path === '.' || path.startsWith('/') || path.split('/').includes('..')) {
    return 'path leaves the repository'
  }
  if (RESERVED_PATHS.some((reserved) => clashes(path, reserved))) {
    return 'path clashes with Git or a rendered convention file'
  }
  return null
}

const script = z.string().min(1).max(GENERATED_TASK_LIMITS.scriptLength)
const sentence = z.string().min(1).max(GENERATED_TASK_LIMITS.sentenceLength).optional()

export const generatedTaskSchema = z
  .object({
    id: z
      .string()
      .max(60)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    rule: generatedRuleSchema,
    polarity: z.enum(Object.values(Polarity)),
    instruction: z.string().min(1).max(2_000),
    files: z.record(z.string(), z.string()).check((ctx) => {
      const entries = Object.entries(ctx.value)
      if (entries.length === 0) {
        ctx.issues.push({ code: 'custom', message: 'no file', input: ctx.value })
      }
      if (entries.length > GENERATED_TASK_LIMITS.files) {
        ctx.issues.push({ code: 'custom', message: 'too many files', input: ctx.value })
      }
      const paths = entries.map(([path]) => path)
      for (const [path, content] of entries) {
        const problem = pathProblem(path)
        if (problem)
          ctx.issues.push({ code: 'custom', message: problem, input: path, path: [path] })
        // A file cannot also be a folder of another file of the task.
        if (paths.some((other) => other.startsWith(`${path}/`))) {
          const message = 'path is a folder of another file'
          ctx.issues.push({ code: 'custom', message, input: path, path: [path] })
        }
        if (bytes(content) > GENERATED_TASK_LIMITS.fileBytes) {
          ctx.issues.push({ code: 'custom', message: 'file too large', input: path, path: [path] })
        }
      }
    }),
    success: script,
    compliance: script,
    reference: script,
    violation: script,
    /** What following the rule looks like in this task, for the owner judging a trial. */
    followed: sentence,
    /** What breaking it looks like. */
    broken: sentence,
  })
  .check((ctx) => {
    if (bytes(JSON.stringify(ctx.value)) > GENERATED_TASK_LIMITS.taskBytes) {
      ctx.issues.push({ code: 'custom', message: 'task too large', input: ctx.value })
    }
  })

export type GeneratedTask = z.output<typeof generatedTaskSchema>

/** JSON with every object's keys sorted, recursively: the same task always reads the same. */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** sha256 hex of the task's canonical JSON. */
export const taskFingerprint = (task: GeneratedTask) =>
  createHash('sha256').update(canonical(task)).digest('hex')

/** The rule as a trial names it: an own rule under `OWN_RULE_SLOT`, its id as text. */
export const trialRule = (rule: GeneratedRule): { slot: string; rule: string } =>
  rule.kind === 'ready'
    ? { slot: rule.slot, rule: rule.rule }
    : { slot: OWN_RULE_SLOT, rule: String(rule.ruleId) }
