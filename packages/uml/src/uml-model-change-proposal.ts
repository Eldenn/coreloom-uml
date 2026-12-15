// The one door of a proposed batch: `checkProposal` takes what a source sent, as it was sent, and
// says whether it can be stored. It refuses a value that looks like a secret before anything else
// reads the batch (so no message repeats one), then reads it with the schema of its origin, then
// runs every rule of `checkChangeSet`. The API stores a proposal only through it.
import type { z } from 'zod'
import {
  MODEL_CHANGE_LIMITS,
  type ModelChange,
  type ModelChangeOrigin,
  type ModelChangeProblem,
  modelChangeBatchSchema,
} from './uml-model-change.ts'
import {
  type ChangeSetCheck,
  type ChangeSetOptions,
  checkChangeSet,
} from './uml-model-change-check.ts'
import { secretLikeInput } from './uml-model-change-secrets.ts'

interface ProposalOptions extends Omit<ChangeSetOptions, 'origin'> {
  /** Who sends the batch: its schema, and whether it may link to code. */
  origin: ModelChangeOrigin
}

/** A batch as the schema of its origin reads it. */
interface ModelChangeBatch {
  summary: string
  changes: ModelChange[]
}

/** What `checkProposal` found. The batch can be stored when `problems` is empty. */
interface ProposalCheck {
  /** Every reason to refuse it: a secret alone, else the schema's, else `checkChangeSet`'s. */
  problems: ModelChangeProblem[]
  /** The batch as read, or `null` when it holds a secret or the schema refuses it. */
  batch: ModelChangeBatch | null
  /** `checkChangeSet`'s answer (the order, the no-ops, the model after), when the batch reads. */
  check: ChangeSetCheck | null
}

/** A field name as a message may name it: a plain identifier, else a placeholder. */
const fieldName = (field: string) =>
  /^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(field) ? field : '<field>'

/** Where an issue is: `changes[1].label`, `summary`, or `the batch`. */
function pathOf(path: readonly PropertyKey[]): string {
  let out = ''
  for (const part of path)
    out += typeof part === 'number' ? `[${part}]` : `${out ? '.' : ''}${fieldName(String(part))}`
  return out || 'the batch'
}

/** The raw operations of an input, to name the ones its origin cannot send. */
function rawOps(input: unknown): unknown[] {
  if (!input || typeof input !== 'object' || !('changes' in input)) return []
  const { changes } = input as { changes: unknown }
  if (!Array.isArray(changes)) return []
  return changes.map((change) =>
    change && typeof change === 'object' && 'op' in change ? (change as { op: unknown }).op : null,
  )
}

/**
 * One problem per schema issue, with a message that names a field only by a plain identifier and
 * never repeats a value: zod's own message, or, for fields it does not know, their names. An
 * operation the origin cannot send (an agent and `link_code`) reads as `op_not_allowed`.
 */
function schemaProblems(
  issues: readonly z.core.$ZodIssue[],
  input: unknown,
  origin: ModelChangeOrigin,
): ModelChangeProblem[] {
  const out: ModelChangeProblem[] = []
  const notAllowed = new Set<number>()
  if (origin === 'agent')
    for (const [index, op] of rawOps(input).entries())
      if (op === 'link_code') {
        notAllowed.add(index)
        out.push({
          code: 'op_not_allowed',
          index,
          message: `changes[${index}] (link_code): an agent cannot link an element to code: the owner does, from the element’s sheet.`,
        })
      }
  for (const issue of issues) {
    const [first, index] = issue.path
    const at = first === 'changes' && typeof index === 'number' ? index : undefined
    if (at !== undefined && notAllowed.has(at)) continue
    const where = pathOf(issue.path)
    const message =
      issue.code === 'unrecognized_keys'
        ? `${where}: unknown field ${issue.keys.map(fieldName).join(', ')}: send only the fields of ${at !== undefined ? 'its operation' : 'a batch (summary, changes)'}.`
        : `${where}: ${issue.message}`
    out.push({ code: 'invalid_change', ...(at !== undefined ? { index: at } : {}), message })
  }
  out.sort((a, b) => (a.index ?? -1) - (b.index ?? -1))
  const max = MODEL_CHANGE_LIMITS.problems
  if (out.length <= max) return out
  return [
    ...out.slice(0, max - 1),
    { code: 'invalid_change', message: `And ${out.length - max + 1} more problems.` },
  ]
}

/**
 * Whether a batch, as a source sent it (`input`, any JSON), can be stored as a proposal on
 * `model`, in this order: a value or a field name that looks like a secret refuses the whole batch
 * and nothing else is said (`secretLikeInput`); then the schema of the origin
 * (`modelChangeBatchSchema(origin)`: an agent sends no `link_code`) refuses what it cannot read,
 * change by change, at most `MODEL_CHANGE_LIMITS.problems`; then every rule of `checkChangeSet`,
 * given the views. Pure: same input, same output.
 */
function checkProposal(
  model: Parameters<typeof checkChangeSet>[0],
  input: unknown,
  options: ProposalOptions,
): ProposalCheck {
  const secret = secretLikeInput(input)
  if (secret) return { problems: [secret], batch: null, check: null }
  const parsed = modelChangeBatchSchema(options.origin).safeParse(input)
  if (!parsed.success)
    return {
      problems: schemaProblems(parsed.error.issues, input, options.origin),
      batch: null,
      check: null,
    }
  const batch: ModelChangeBatch = parsed.data
  const check = checkChangeSet(model, batch.changes, options)
  return { problems: check.problems, batch, check }
}

export { checkProposal, type ModelChangeBatch, type ProposalCheck, type ProposalOptions }
