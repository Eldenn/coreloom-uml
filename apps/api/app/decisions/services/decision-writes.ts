import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { POINTED_LABEL_MAX_LENGTH } from '#app/assistant/constants/assistant'
import {
  DECISION_LIMITS,
  type DecisionOption,
  type DecisionOrigin,
  type DecisionPartRef,
  DecisionStatus,
} from '#app/decisions/constants/decision'
import Decision from '#app/decisions/models/decision'
import DecisionPart from '#app/decisions/models/decision-part'
import { reviewed } from '#app/decisions/services/agent-proposals'
import {
  elementsNamedByParts,
  elementsProblem,
  partIdentity,
} from '#app/decisions/services/decision-elements'
import Diagram from '#app/diagrams/models/diagram'
import type Project from '#app/projects/models/project'
import Requirement from '#app/requirements/models/requirement'
import { assertOwner } from '#app/shared/authorization/assert-owner'
import type User from '#app/users/models/user'

export const DECISION_NOT_FOUND = { error: { message: 'Decision not found' } } as const
export const DECISIONS_FULL = {
  error: { message: `A project holds at most ${DECISION_LIMITS.perProject} decisions.` },
} as const

type OptionInput = { name: string; pros?: string | null; cons?: string | null }

export type DecisionFields = {
  title: string
  context?: string | null
  options: OptionInput[]
  chosen?: string | null
  consequences?: string | null
  status?: DecisionStatus
  supersededById?: number | null
  requirementIds?: number[]
  diagramIds?: number[]
  /** Parts of views of the project it names; replaces the whole set when given. */
  parts?: DecisionPartRef[]
  /**
   * Elements of the project's architecture model it names (ids, with `architecture-model` on);
   * replaces the whole set when given. A part naming one linked element joins them (see `links`).
   */
  elements?: number[]
  /** Set to `agent` by the MCP tool only; the owner's review sets it back to `owner`. */
  origin?: DecisionOrigin
  /** A coding agent's proposal: the standing decision of the project it says no longer holds. */
  supersedesId?: number | null
}

/** The body of a 422: the field that cannot be stored and why. */
export type DecisionRefusal = { error: { message: string; field: keyof DecisionFields } }
const refuse = (field: keyof DecisionFields, message: string): DecisionRefusal => ({
  error: { field, message },
})

/** The decision with its links if `user` owns it, else null: callers answer 404 either way. */
export async function findOwnedDecision(id: number, user: User): Promise<Decision | null> {
  const found = await Decision.query().where('id', id).first()
  if (!found || !assertOwner(found, user)) return null
  return loadLinks(found)
}

/** The relations a decision's output lists. */
type LinkName = 'requirements' | 'diagrams' | 'parts' | 'elements'
type LinkScope<Name extends LinkName> = (builder: NonNullable<Decision[Name]>['builder']) => void

/**
 * What a decision is linked to, each relation with what is read of it: the one list `withLinks`
 * and `loadLinks` both read, so the two never load different links.
 */
const LINKS: { [Name in LinkName]: LinkScope<Name> } = {
  requirements: (requirements) => requirements.select('id'),
  diagrams: (diagrams) => diagrams.select('id'),
  parts: (parts) => parts.orderBy('id', 'asc'),
  elements: (elements) => elements.select('id', 'key', 'label', 'kind'),
}
const LINK_NAMES = Object.keys(LINKS) as LinkName[]

/** Loads what a decision is linked to (requirements, diagrams, parts, elements), which its output lists. */
export function withLinks(query: ModelQueryBuilderContract<typeof Decision>) {
  for (const name of LINK_NAMES) preloadLink(query, name)
  return query
}

function preloadLink<Name extends LinkName>(
  query: ModelQueryBuilderContract<typeof Decision>,
  name: Name,
) {
  query.preload(name, LINKS[name])
}

/**
 * What keeps the decision as it would be stored from making sense, or null. `fields` are the
 * ones being written, `next` the decision once they are.
 */
async function problem(
  projectId: number,
  selfId: number | null,
  fields: Partial<DecisionFields>,
  next: Pick<Decision, 'options' | 'chosen' | 'status' | 'supersededById'>,
  client?: TransactionClientContract,
): Promise<DecisionRefusal | null> {
  const names = next.options.map((option) => option.name)
  if (new Set(names).size !== names.length)
    return refuse('options', 'Two options have the same name.')
  if (next.chosen !== null && !names.includes(next.chosen))
    return refuse('chosen', 'The chosen option is not one of the options.')
  if (next.status === DecisionStatus.Accepted && next.chosen === null)
    return refuse('chosen', 'An accepted decision names the option chosen.')

  if (next.supersededById !== null) {
    if (next.status !== DecisionStatus.Superseded)
      return refuse('supersededById', 'Only a superseded decision names the one that replaced it.')
    const other =
      next.supersededById === selfId
        ? null
        : await Decision.query({ client }).where({ id: next.supersededById, projectId }).first()
    if (!other) return refuse('supersededById', 'This is not another decision of the project.')
  }

  if (fields.supersedesId != null) {
    const replaced = await reviewed(
      Decision.query({ client }).where({ id: fields.supersedesId, projectId }),
    )
      .whereNot('status', DecisionStatus.Superseded)
      .first()
    if (!replaced || replaced.id === selfId)
      return refuse('supersedesId', 'This is not a standing decision of the project.')
  }

  if (fields.requirementIds?.length) {
    const found = await Requirement.query({ client })
      .where('projectId', projectId)
      .whereIn('id', fields.requirementIds)
      .count('* as total')
    if (Number(found[0].$extras.total) !== fields.requirementIds.length)
      return refuse('requirementIds', 'These are not all requirements of the project.')
  }
  if (fields.diagramIds?.length) {
    const found = await Diagram.query({ client })
      .whereIn('id', fields.diagramIds)
      .whereIn('architectureId', (architectures) =>
        architectures.from('architectures').select('id').where('project_id', projectId),
      )
      .count('* as total')
    if (Number(found[0].$extras.total) !== fields.diagramIds.length)
      return refuse('diagramIds', 'These are not all diagrams of the project.')
  }
  if (fields.parts?.length && !(await partsInProject(projectId, fields.parts, client)))
    return refuse('parts', 'These are not all parts of diagrams of the project.')
  const elements = await elementsProblem(projectId, selfId, fields.elements ?? [], client)
  if (elements) return refuse('elements', elements)
  return null
}

/**
 * Whether every part names a diagram of the project. Whether its label is still in that view is
 * not asked: a view changes between the click and the save, and the design review says it.
 */
async function partsInProject(
  projectId: number,
  parts: readonly DecisionPartRef[],
  client?: TransactionClientContract,
): Promise<boolean> {
  const diagramIds = [...new Set(parts.map((part) => part.diagramId))]
  const found = await Diagram.query({ client })
    .whereIn('id', diagramIds)
    .whereIn('architectureId', (architectures) =>
      architectures.from('architectures').select('id').where('project_id', projectId),
    )
    .count('* as total')
  return Number(found[0].$extras.total) === diagramIds.length
}

/** Replaces the parts a decision names, each once. */
async function replaceParts(
  decision: Decision,
  parts: readonly DecisionPartRef[],
  trx: TransactionClientContract,
) {
  await DecisionPart.query({ client: trx }).where('decisionId', decision.id).delete()
  const unique = new Map(
    parts.map((part) => [JSON.stringify([part.diagramId, part.type, part.label]), part]),
  )
  await DecisionPart.createMany(
    [...unique.values()].map(({ diagramId, type, label }) => ({
      decisionId: decision.id,
      diagramId,
      type,
      label,
    })),
    { client: trx },
  )
}

const cleanOptions = (options: OptionInput[]): DecisionOption[] =>
  options.map((option) => ({
    name: option.name,
    pros: option.pros || null,
    cons: option.cons || null,
  }))

/** Writes the fields given onto `decision`, without saving it. */
function assign(decision: Decision, fields: Partial<DecisionFields>) {
  if (fields.title !== undefined) decision.title = fields.title
  if (fields.context !== undefined) decision.context = fields.context || null
  if (fields.options !== undefined) decision.options = cleanOptions(fields.options)
  if (fields.chosen !== undefined) decision.chosen = fields.chosen
  if (fields.consequences !== undefined) decision.consequences = fields.consequences || null
  if (fields.status !== undefined) decision.status = fields.status
  if (fields.supersededById !== undefined) decision.supersededById = fields.supersededById
  if (fields.origin !== undefined) decision.origin = fields.origin
  if (fields.supersedesId !== undefined) decision.supersedesId = fields.supersedesId
}

/** Saves `decision` and, when given, replaces the sets it is linked to; answers it with its links. */
async function save(
  decision: Decision,
  fields: Partial<DecisionFields>,
  client?: TransactionClientContract,
): Promise<Decision> {
  const write = async (trx: TransactionClientContract) => {
    decision.useTransaction(trx)
    await decision.save()
    if (fields.requirementIds)
      await decision.related('requirements').sync(fields.requirementIds, true, trx)
    if (fields.diagramIds) await decision.related('diagrams').sync(fields.diagramIds, true, trx)
    const { parts, elements } = await links(decision, fields, trx)
    if (parts) await replaceParts(decision, parts, trx)
    if (elements) await decision.related('elements').sync(elements, true, trx)
  }
  await (client ? write(client) : db.transaction(write))
  return loadLinks(await Decision.query({ client }).where('id', decision.id).firstOrFail())
}

/**
 * Loads the links `withLinks` preloads, one relation after the other: `preload` runs them at
 * once, which on one connection (a transaction's) overlaps queries on the same client.
 */
async function loadLinks(decision: Decision): Promise<Decision> {
  for (const name of LINK_NAMES) await loadLink(decision, name)
  return decision
}

function loadLink<Name extends LinkName>(decision: Decision, name: Name) {
  return decision.load(name, LINKS[name])
}

/**
 * The parts and elements a save stores: a part that names one linked element of its view, as
 * served, is stored as that element instead (`elementsNamedByParts`), while the decision names
 * fewer than `DECISION_LIMITS.elements`; past it, the part stays a part.
 */
async function links(
  decision: Decision,
  fields: Partial<DecisionFields>,
  trx: TransactionClientContract,
): Promise<Pick<DecisionFields, 'parts' | 'elements'>> {
  if (!fields.parts) return { elements: fields.elements }
  const named = await elementsNamedByParts(fields.parts, trx)
  if (!named.size) return fields
  const elements = new Set(fields.elements ?? (await elementIdsOf(decision.id, trx)))
  const parts = fields.parts.filter((part) => {
    const elementId = named.get(partIdentity(part))
    if (elementId === undefined) return true
    if (elements.has(elementId)) return false
    if (elements.size >= DECISION_LIMITS.elements) return true
    elements.add(elementId)
    return false
  })
  return { parts, elements: [...elements] }
}

/** The ids of the elements a decision names, as stored. */
async function elementIdsOf(decisionId: number, trx: TransactionClientContract) {
  const rows: { element_id: number }[] = await trx
    .from('decision_elements')
    .where('decision_id', decisionId)
    .select('element_id')
  return rows.map((row) => row.element_id)
}

/** A stored part to store as the element it names (`elementsNamedByParts`). */
export type PartConversion = { partId: number; decisionId: number; elementId: number }

/**
 * Stores parts of decisions as the elements they name, and deletes those parts, in the caller's
 * transaction (an architecture being linked, `node ace model:convert-parts`). A decision already
 * naming `DECISION_LIMITS.elements` elements keeps the parts it cannot take as parts. Answers how
 * many parts were converted.
 */
export async function convertParts(
  conversions: readonly PartConversion[],
  trx: TransactionClientContract,
): Promise<number> {
  const byDecision = new Map<number, PartConversion[]>()
  for (const conversion of conversions)
    byDecision.set(conversion.decisionId, [
      ...(byDecision.get(conversion.decisionId) ?? []),
      conversion,
    ])
  const converted: number[] = []
  for (const [decisionId, list] of byDecision) {
    const elements = new Set(await elementIdsOf(decisionId, trx))
    const added: number[] = []
    for (const { partId, elementId } of list) {
      if (!elements.has(elementId)) {
        if (elements.size >= DECISION_LIMITS.elements) continue
        elements.add(elementId)
        added.push(elementId)
      }
      converted.push(partId)
    }
    if (added.length)
      await trx
        .table('decision_elements')
        .multiInsert(added.map((elementId) => ({ decision_id: decisionId, element_id: elementId })))
  }
  if (converted.length) await DecisionPart.query({ client: trx }).whereIn('id', converted).delete()
  return converted.length
}

/**
 * Adds a decision to an owned project: `full` at the project's limit, a refusal when it does not
 * hold together (422), else the decision with its links.
 */
export async function createDecision(
  project: Project,
  fields: DecisionFields,
  client?: TransactionClientContract,
): Promise<Decision | 'full' | { refused: DecisionRefusal }> {
  const refused = await creationProblem(project, fields, client)
  if (refused === 'full') return 'full'
  return refused ? { refused } : save(draft(project, fields), fields, client)
}

/** A decision of `project` holding `fields`, not saved. */
function draft(project: Project, fields: DecisionFields): Decision {
  const decision = new Decision().fill({
    projectId: project.id,
    userId: project.userId,
    context: null,
    chosen: null,
    consequences: null,
    status: DecisionStatus.Proposed,
    supersededById: null,
    supersedesId: null,
  })
  assign(decision, fields)
  return decision
}

/** Why `createDecision` would not store these fields now, or null: what it checks, writing nothing. */
export async function creationProblem(
  project: Project,
  fields: DecisionFields,
  client?: TransactionClientContract,
): Promise<'full' | DecisionRefusal | null> {
  const held = await Decision.query({ client }).where('projectId', project.id).count('* as total')
  if (Number(held[0].$extras.total) >= DECISION_LIMITS.perProject) return 'full'
  return problem(project.id, null, fields, draft(project, fields), client)
}

/** Changes an owned decision; omitted fields are left as is. A refusal changes nothing. */
export async function updateDecision(
  decision: Decision,
  fields: Partial<DecisionFields>,
  client?: TransactionClientContract,
): Promise<Decision | { refused: DecisionRefusal }> {
  assign(decision, fields)
  const refused = await problem(decision.projectId, decision.id, fields, decision, client)
  return refused ? { refused } : save(decision, fields, client)
}

/** A part's identity on its view, for the maps of `relabelViewParts`. */
export const partKey = (type: string, label: string) => JSON.stringify([type, label])

/**
 * Renames the parts decisions name on views whose parts got other lines without being changed by
 * the owner: a key change of the architecture model renames a sequence participant without a
 * label, which is named by its id. `relabels` maps each view to its parts' new lines, by
 * `partKey(type, old line)`. A part whose new line its decision already names on that view is
 * dropped rather than kept twice. Runs in the caller's transaction (the key change's).
 */
export async function relabelViewParts(
  relabels: ReadonlyMap<number, ReadonlyMap<string, string>>,
  trx: TransactionClientContract,
): Promise<void> {
  for (const [diagramId, lines] of relabels) {
    if (!lines.size) continue
    const parts = await DecisionPart.query({ client: trx }).where('diagramId', diagramId)
    const changed = parts.filter((part) => lines.has(partKey(part.type, part.label)))
    if (!changed.length) continue
    const named = (decisionId: number, type: string, label: string) =>
      JSON.stringify([decisionId, type, label])
    const taken = new Set(
      parts
        .filter((part) => !changed.includes(part))
        .map((part) => named(part.decisionId, part.type, part.label)),
    )
    // Deleted, then created again: two parts may swap lines, which an update in place refuses.
    await DecisionPart.query({ client: trx })
      .whereIn(
        'id',
        changed.map((part) => part.id),
      )
      .delete()
    const renamed = new Map<
      string,
      Pick<DecisionPart, 'decisionId' | 'diagramId' | 'type' | 'label'>
    >()
    for (const part of changed) {
      const label = (lines.get(partKey(part.type, part.label)) ?? part.label).slice(
        0,
        POINTED_LABEL_MAX_LENGTH,
      )
      const key = named(part.decisionId, part.type, label)
      if (taken.has(key) || renamed.has(key)) continue
      renamed.set(key, { decisionId: part.decisionId, diagramId, type: part.type, label })
    }
    await DecisionPart.createMany([...renamed.values()], { client: trx })
  }
}
