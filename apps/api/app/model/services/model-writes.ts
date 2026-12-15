import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  type ArchitectureModel,
  checkModel,
  MODEL_LIMITS,
  type ModelElementKind,
  type ModelElementShape,
  type ModelElement as ModelElementSpec,
  type ModelElementStatus,
  type ModelExtraction,
  type ModelLink,
  type ModelProblem,
  type ModelProblemCode,
  type ModelRelationInteraction,
  type ModelRelation as ModelRelationSpec,
} from '@coreloom-uml/uml'
import { DEFAULT_MODEL_ELEMENT_STATUS } from '#app/model/constants/model'
import ModelElement from '#app/model/models/model-element'
import ModelRelation from '#app/model/models/model-relation'
import {
  nextModelRevision,
  projectElements,
  projectRelations,
} from '#app/model/services/model-rows'
import Project from '#app/projects/models/project'
import { PgErrorCode } from '#app/shared/database/pg-error'

/*
 * The only writers of `model_elements` and `model_relations`. The routes call them, and so will
 * the linked views, the assistant and accepted proposals, inside their own transaction (`client`).
 * Each write locks the project row, so two writes never race past the check, builds the model as
 * it would be after the write and refuses it when `checkModel` (`@coreloom-uml/uml`) finds an
 * error. The caller has already checked that the project is the user's.
 */

export const MODEL_ELEMENT_NOT_FOUND = { error: { message: 'Model element not found' } } as const
export const MODEL_RELATION_NOT_FOUND = { error: { message: 'Model relation not found' } } as const
export const MODEL_ELEMENTS_FULL = {
  error: { message: `A project's model holds at most ${MODEL_LIMITS.elements} elements.` },
} as const
export const MODEL_RELATIONS_FULL = {
  error: { message: `A project's model holds at most ${MODEL_LIMITS.relations} relations.` },
} as const

/** The body of a 422 for a write that would break the model: one entry per problem found. */
export function invalidModel(problems: ModelProblem[]) {
  return { error: { message: 'This model is not valid.', problems } }
}

export type ModelWriteResult<T> =
  | { ok: true; value: T }
  /** The project, the element or the relation is gone. */
  | { ok: false; reason: 'not_found' }
  /** The project's model holds as many elements (or relations) as it may. */
  | { ok: false; reason: 'full' }
  | { ok: false; reason: 'invalid'; problems: ModelProblem[] }

export type ElementFields = {
  key: string
  kind: ModelElementKind
  parentId?: number | null
  label: string
  description?: string | null
  technology?: string | null
  external?: boolean
  shape?: ModelElementShape | null
  status?: ModelElementStatus
  owner?: string | null
  tags?: string[]
  links?: ModelLink[]
}

/** What a `PATCH` changes: omitted fields are left as is, `null` clears an optional one. */
export type ElementChanges = Partial<Omit<ElementFields, 'key'>>

export type RelationFields = {
  fromId: number
  toId: number
  /** `null` or `''`: no label. */
  label?: string | null
  technology?: string | null
  interaction?: ModelRelationInteraction | null
}

/** Its ends stay: a relation is identified by them. */
export type RelationChanges = Partial<Omit<RelationFields, 'fromId' | 'toId'>>

/** The columns of an element the model reads. */
type ElementValues = {
  key: string
  kind: ModelElementKind
  parentId: number | null
  label: string
  description: string | null
  technology: string | null
  external: boolean
  shape: ModelElementShape | null
  status: ModelElementStatus
  owner: string | null
  tags: string[]
  links: ModelLink[]
}

/** The columns of a relation the model reads. */
type RelationValues = {
  fromId: number
  toId: number
  label: string
  technology: string | null
  interaction: ModelRelationInteraction | null
}

const NOT_FOUND = { ok: false, reason: 'not_found' } as const
const FULL = { ok: false, reason: 'full' } as const

const invalid = (problems: ModelProblem[]) => ({ ok: false, reason: 'invalid', problems }) as const

/** An empty text is no text. */
const textOrNull = (value: string | null | undefined) => value || null

function elementValues(element: ModelElement): ElementValues {
  return {
    key: element.key,
    kind: element.kind,
    parentId: element.parentId,
    label: element.label,
    description: element.description,
    technology: element.technology,
    external: element.external,
    shape: element.shape,
    status: element.status,
    owner: element.owner,
    tags: element.tags,
    links: element.links,
  }
}

/** `values` with `changes` applied: only the fields present in `changes`. */
function changedElement(values: ElementValues, changes: ElementChanges): ElementValues {
  const next = { ...values }
  if (changes.kind !== undefined) next.kind = changes.kind
  if (changes.parentId !== undefined) next.parentId = changes.parentId
  if (changes.label !== undefined) next.label = changes.label
  if (changes.description !== undefined) next.description = textOrNull(changes.description)
  if (changes.technology !== undefined) next.technology = textOrNull(changes.technology)
  if (changes.external !== undefined) next.external = changes.external
  if (changes.shape !== undefined) next.shape = changes.shape
  if (changes.status !== undefined) next.status = changes.status
  if (changes.owner !== undefined) next.owner = textOrNull(changes.owner)
  if (changes.tags !== undefined) next.tags = changes.tags
  if (changes.links !== undefined) next.links = changes.links
  return next
}

function newElement(fields: ElementFields): ElementValues {
  const { key, kind, label } = fields
  const empty: ElementValues = {
    key,
    kind,
    parentId: null,
    label,
    description: null,
    technology: null,
    external: false,
    shape: null,
    status: DEFAULT_MODEL_ELEMENT_STATUS,
    owner: null,
    tags: [],
    links: [],
  }
  return changedElement(empty, fields)
}

/** The element as the model of `packages/uml` reads it: its parent by key, no null. */
function elementSpec(
  values: ElementValues,
  keyById: ReadonlyMap<number, string>,
): ModelElementSpec {
  const spec: ModelElementSpec = {
    key: values.key,
    kind: values.kind,
    label: values.label,
    external: values.external,
    status: values.status,
    tags: values.tags,
    links: values.links,
  }
  const parentKey = values.parentId === null ? undefined : keyById.get(values.parentId)
  if (parentKey !== undefined) spec.parentKey = parentKey
  if (values.description !== null) spec.description = values.description
  if (values.technology !== null) spec.technology = values.technology
  if (values.shape !== null) spec.shape = values.shape
  if (values.owner !== null) spec.owner = values.owner
  return spec
}

function relationValues(relation: ModelRelation): RelationValues {
  return {
    fromId: relation.fromId,
    toId: relation.toId,
    label: relation.label,
    technology: relation.technology,
    interaction: relation.interaction,
  }
}

function relationSpec(
  values: RelationValues,
  keyById: ReadonlyMap<number, string>,
): ModelRelationSpec {
  const spec: ModelRelationSpec = {
    fromKey: keyById.get(values.fromId) ?? '',
    toKey: keyById.get(values.toId) ?? '',
    label: values.label,
  }
  if (values.technology !== null) spec.technology = values.technology
  if (values.interaction !== null) spec.interaction = values.interaction
  return spec
}

const keysById = (elements: readonly ModelElement[]) =>
  new Map(elements.map((element) => [element.id, element.key]))

/**
 * The problems of the parent of an element: an id that names no element of this project. Said
 * here because the model names a parent by key, which an id from elsewhere does not have.
 */
function parentProblems(values: ElementValues, keyById: ReadonlyMap<number, string>) {
  if (values.parentId === null || keyById.has(values.parentId)) return []
  const problem: ModelProblem = {
    code: 'parent_missing',
    severity: 'error',
    message: `Element ${values.key}: its parent ${values.parentId} is not an element of this project's model.`,
    key: values.key,
  }
  return [problem]
}

/** The problems of the ends of a relation: an id that names no element of this project. */
function endProblems(values: RelationValues, keyById: ReadonlyMap<number, string>) {
  const out: ModelProblem[] = []
  for (const end of new Set([values.fromId, values.toId]))
    if (!keyById.has(end))
      out.push({
        code: 'relation_end_missing',
        severity: 'error',
        message: `Relation: element ${end} is not an element of this project's model.`,
      })
  return out
}

/** The problems that block a write of `model`: none when every problem is a warning. */
function blockingProblems(model: ArchitectureModel): ModelProblem[] {
  const problems = checkModel(model)
  return problems.some((problem) => problem.severity === 'error') ? problems : []
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === PgErrorCode.UniqueViolation
}

export type DuplicateProblem = { code: ModelProblemCode; message: string }

/**
 * What a write answers when the database refuses it: the `duplicate` problem for a unique
 * violation (a key or a relation written by something that skipped this service), `null` for any
 * other error, which the caller throws again.
 */
export function uniqueViolationResult(
  error: unknown,
  duplicate: DuplicateProblem,
): ModelWriteResult<never> | null {
  if (!isUniqueViolation(error)) return null
  return invalid([{ ...duplicate, severity: 'error' }])
}

/**
 * Runs `work` in a transaction (a savepoint inside `client`) that first locks the project row.
 * A unique violation that still gets through (a key or a relation written by something that
 * skipped this service) reads as the matching problem, not as a 500.
 */
async function lockedWrite<T>(
  projectId: number,
  duplicate: DuplicateProblem,
  work: (trx: TransactionClientContract) => Promise<ModelWriteResult<T>>,
  client?: TransactionClientContract,
): Promise<ModelWriteResult<T>> {
  try {
    return await (client ?? db).transaction(async (trx) => {
      const project = await Project.query({ client: trx })
        .where('id', projectId)
        .forUpdate()
        .first()
      if (!project) return NOT_FOUND
      return work(trx)
    })
  } catch (error) {
    const result = uniqueViolationResult(error, duplicate)
    if (!result) throw error
    return result
  }
}

export const DUPLICATE_KEY = {
  code: 'duplicate_key',
  message: 'Another element of the model has this key.',
} as const
export const DUPLICATE_RELATION = {
  code: 'duplicate_relation',
  message: 'The model already holds a relation with these ends and label.',
} as const

/*
 * An element write checks the elements only: with its key unchanged, a write of an element
 * changes no relation's problems, and a deletion takes the element's relations with it.
 */

/** Adds an element to the model of an owned project. */
export function createElement(
  project: Project,
  fields: ElementFields,
  client?: TransactionClientContract,
): Promise<ModelWriteResult<ModelElement>> {
  return lockedWrite(
    project.id,
    DUPLICATE_KEY,
    async (trx) => {
      const elements = await projectElements(project.id, trx)
      if (elements.length >= MODEL_LIMITS.elements) return FULL
      const values = newElement(fields)
      const keyById = keysById(elements)
      const parent = parentProblems(values, keyById)
      if (parent.length) return invalid(parent)
      const model = {
        elements: [
          ...elements.map((element) => elementSpec(elementValues(element), keyById)),
          elementSpec(values, keyById),
        ],
        relations: [],
      }
      const problems = blockingProblems(model)
      if (problems.length) return invalid(problems)

      const created = await ModelElement.create(
        {
          ...values,
          projectId: project.id,
          userId: project.userId,
          revision: await nextModelRevision(trx),
        },
        { client: trx },
      )
      return { ok: true, value: created }
    },
    client,
  )
}

/** Changes an element of an owned project's model; its key never changes here. */
export function updateElement(
  project: Project,
  elementId: number,
  changes: ElementChanges,
  client?: TransactionClientContract,
): Promise<ModelWriteResult<ModelElement>> {
  return lockedWrite(
    project.id,
    DUPLICATE_KEY,
    async (trx) => {
      const elements = await projectElements(project.id, trx)
      const element = elements.find((candidate) => candidate.id === elementId)
      if (!element) return NOT_FOUND
      const values = changedElement(elementValues(element), changes)
      const keyById = keysById(elements)
      const parent = parentProblems(values, keyById)
      if (parent.length) return invalid(parent)
      const model = {
        elements: elements.map((candidate) =>
          elementSpec(candidate === element ? values : elementValues(candidate), keyById),
        ),
        relations: [],
      }
      const problems = blockingProblems(model)
      if (problems.length) return invalid(problems)

      element.useTransaction(trx)
      element.merge(values)
      // A change that changes nothing keeps the revision: no tab has to see the element as stale.
      if (element.$isDirty) element.revision = await nextModelRevision(trx)
      await element.save()
      return { ok: true, value: element }
    },
    client,
  )
}

/**
 * Deletes an element of an owned project's model, with its relations and its code links (the
 * foreign keys cascade); its children are left without a parent, which the check confirms the
 * registry allows.
 */
export function deleteElement(
  project: Project,
  elementId: number,
  client?: TransactionClientContract,
): Promise<ModelWriteResult<null>> {
  return lockedWrite(
    project.id,
    DUPLICATE_KEY,
    async (trx) => {
      const elements = await projectElements(project.id, trx)
      const element = elements.find((candidate) => candidate.id === elementId)
      if (!element) return NOT_FOUND
      const keyById = keysById(elements)
      keyById.delete(element.id)
      const model = {
        elements: elements
          .filter((candidate) => candidate !== element)
          .map((candidate) => elementSpec(elementValues(candidate), keyById)),
        relations: [],
      }
      const problems = blockingProblems(model)
      if (problems.length) return invalid(problems)

      // Its children lose their parent here rather than through `ON DELETE SET NULL`, so they get
      // a new revision: a tab that read them before cannot put the old parent back.
      if (elements.some((candidate) => candidate.parentId === element.id)) {
        await trx
          .from('model_elements')
          .where('project_id', project.id)
          .where('parent_id', element.id)
          .update({
            parent_id: null,
            revision: await nextModelRevision(trx),
            updated_at: new Date(),
          })
      }
      element.useTransaction(trx)
      await element.delete()
      return { ok: true, value: null }
    },
    client,
  )
}

/** The whole model of the project after a relation write: `relations` as they would be. */
function modelWith(
  elements: readonly ModelElement[],
  relations: readonly RelationValues[],
): ArchitectureModel {
  const keyById = keysById(elements)
  return {
    elements: elements.map((element) => elementSpec(elementValues(element), keyById)),
    relations: relations.map((relation) => relationSpec(relation, keyById)),
  }
}

/** The model of `packages/uml` built from a project's rows: parents and ends by key. */
export function modelFromRows(
  elements: readonly ModelElement[],
  relations: readonly ModelRelation[],
): ArchitectureModel {
  return modelWith(elements, relations.map(relationValues))
}

/** Adds a relation between two elements of an owned project's model. */
export function createRelation(
  project: Project,
  fields: RelationFields,
  client?: TransactionClientContract,
): Promise<ModelWriteResult<ModelRelation>> {
  return lockedWrite(
    project.id,
    DUPLICATE_RELATION,
    async (trx) => {
      const relations = await projectRelations(project.id, trx)
      if (relations.length >= MODEL_LIMITS.relations) return FULL
      const elements = await projectElements(project.id, trx)
      const values: RelationValues = {
        fromId: fields.fromId,
        toId: fields.toId,
        label: fields.label ?? '',
        technology: textOrNull(fields.technology),
        interaction: fields.interaction ?? null,
      }
      const ends = endProblems(values, keysById(elements))
      if (ends.length) return invalid(ends)
      const problems = blockingProblems(
        modelWith(elements, [...relations.map(relationValues), values]),
      )
      if (problems.length) return invalid(problems)

      const created = await ModelRelation.create(
        { ...values, projectId: project.id, userId: project.userId },
        { client: trx },
      )
      return { ok: true, value: created }
    },
    client,
  )
}

/** Changes the label, technology or interaction of a relation of an owned project's model. */
export function updateRelation(
  project: Project,
  relationId: number,
  changes: RelationChanges,
  client?: TransactionClientContract,
): Promise<ModelWriteResult<ModelRelation>> {
  return lockedWrite(
    project.id,
    DUPLICATE_RELATION,
    async (trx) => {
      const relations = await projectRelations(project.id, trx)
      const relation = relations.find((candidate) => candidate.id === relationId)
      if (!relation) return NOT_FOUND
      const values = relationValues(relation)
      if (changes.label !== undefined) values.label = changes.label ?? ''
      if (changes.technology !== undefined) values.technology = textOrNull(changes.technology)
      if (changes.interaction !== undefined) values.interaction = changes.interaction
      const elements = await projectElements(project.id, trx)
      const problems = blockingProblems(
        modelWith(
          elements,
          relations.map((candidate) =>
            candidate === relation ? values : relationValues(candidate),
          ),
        ),
      )
      if (problems.length) return invalid(problems)

      relation.useTransaction(trx)
      relation.merge(values)
      await relation.save()
      return { ok: true, value: relation }
    },
    client,
  )
}

/** Deletes a relation of an owned project's model; removing one breaks no rule, so no check. */
export function deleteRelation(
  project: Project,
  relationId: number,
  client?: TransactionClientContract,
): Promise<ModelWriteResult<null>> {
  return lockedWrite(
    project.id,
    DUPLICATE_RELATION,
    async (trx) => {
      const relation = await ModelRelation.query({ client: trx })
        .where('projectId', project.id)
        .where('id', relationId)
        .first()
      if (!relation) return NOT_FOUND
      await relation.delete()
      return { ok: true, value: null }
    },
    client,
  )
}

/**
 * Changes the key of an element of an owned project's model, with a new revision. Only the key
 * change of `key-change.ts` calls it, in the transaction that rewrites the views: on its own it
 * would leave every view that names the old key pointing at nothing.
 */
export function renameElementKey(
  project: Project,
  elementId: number,
  key: string,
  client?: TransactionClientContract,
): Promise<ModelWriteResult<ModelElement>> {
  return lockedWrite(
    project.id,
    DUPLICATE_KEY,
    async (trx) => {
      const elements = await projectElements(project.id, trx)
      const element = elements.find((candidate) => candidate.id === elementId)
      if (!element) return NOT_FOUND
      if (element.key === key) return { ok: true, value: element }
      const keyById = keysById(elements)
      keyById.set(element.id, key)
      const relations = await projectRelations(project.id, trx)
      const model = {
        elements: elements.map((candidate) =>
          elementSpec(
            candidate === element ? { ...elementValues(candidate), key } : elementValues(candidate),
            keyById,
          ),
        ),
        relations: relations.map((relation) => relationSpec(relationValues(relation), keyById)),
      }
      const problems = blockingProblems(model)
      if (problems.length) return invalid(problems)

      element.useTransaction(trx)
      element.key = key
      element.revision = await nextModelRevision(trx)
      await element.save()
      return { ok: true, value: element }
    },
    client,
  )
}

/**
 * What saving a linked view writes, computed (by `extractFromView`) from the model as it is under
 * the project's lock, inside the write's transaction.
 */
export type ViewExtractor = (
  model: ArchitectureModel,
  trx: TransactionClientContract,
  /** The rows the model was built from, with their revisions. */
  rows: { elements: readonly ModelElement[] },
) => Promise<ModelExtraction>

/**
 * What `writeViewChanges` wrote: the warnings, and the model as it is after the write with its
 * revision (0 for an empty model), built from the rows in hand rather than read again.
 */
export type ViewChangesWritten = {
  problems: ModelProblem[]
  model: ArchitectureModel
  modelRevision: number
}

const hasError = (problems: readonly ModelProblem[]) =>
  problems.some((problem) => problem.severity === 'error')

/** The fields of a new element from the model's spec of it, its parent set afterwards. */
function createdFields(spec: ModelElementSpec): ElementFields {
  return {
    key: spec.key,
    kind: spec.kind,
    label: spec.label,
    description: spec.description ?? null,
    technology: spec.technology ?? null,
    external: spec.external ?? false,
    shape: spec.shape ?? null,
    status: spec.status,
    owner: spec.owner ?? null,
    tags: spec.tags,
    links: spec.links,
  }
}

/**
 * Writes what a save of a linked view changed, in one batch: the model is loaded once under the
 * project's lock, `extract` reads it (its problems come from one `checkModel` of the model as it
 * would be after), and an error refuses the whole write. Otherwise every element created and
 * updated takes one new revision, then relations are created and updated. Answers the warnings
 * and the model after the write.
 */
export function writeViewChanges(
  project: Project,
  extract: ViewExtractor,
  client?: TransactionClientContract,
): Promise<ModelWriteResult<ViewChangesWritten>> {
  return lockedWrite(
    project.id,
    DUPLICATE_KEY,
    async (trx) => {
      const elements = await projectElements(project.id, trx)
      const relations = await projectRelations(project.id, trx)
      const extraction = await extract(modelFromRows(elements, relations), trx, { elements })
      if (hasError(extraction.problems)) return invalid(extraction.problems)
      const { createElements, updateElements, createRelations, updateRelations } = extraction
      const writesElements = createElements.length > 0 || updateElements.length > 0
      const revision = writesElements ? await nextModelRevision(trx) : null

      const byKey = new Map(elements.map((element) => [element.key, element]))
      const idOf = (key: string | null | undefined) =>
        key === null || key === undefined ? null : (byKey.get(key)?.id ?? null)
      for (const spec of createElements) {
        const created = await ModelElement.create(
          {
            ...newElement(createdFields(spec)),
            projectId: project.id,
            userId: project.userId,
            ...(revision !== null ? { revision } : {}),
          },
          { client: trx },
        )
        byKey.set(created.key, created)
      }
      // Parents last: a new box may sit in a boundary created by the same save.
      for (const spec of createElements) {
        const created = byKey.get(spec.key)
        const parentId = idOf(spec.parentKey)
        if (!created || parentId === null) continue
        created.useTransaction(trx)
        created.parentId = parentId
        await created.save()
      }
      for (const { key, changes } of updateElements) {
        const element = byKey.get(key)
        if (!element) continue
        const { parentKey, ...rest } = changes
        const values = changedElement(elementValues(element), rest)
        if (parentKey !== undefined) values.parentId = idOf(parentKey)
        element.useTransaction(trx)
        element.merge(values)
        if (element.$isDirty && revision !== null) element.revision = revision
        await element.save()
      }

      const relationKey = (fromId: number, toId: number, label: string) =>
        JSON.stringify([fromId, toId, label])
      const relationByKey = new Map(
        relations.map((relation) => [
          relationKey(relation.fromId, relation.toId, relation.label),
          relation,
        ]),
      )
      const createdRelations: ModelRelation[] = []
      for (const spec of createRelations) {
        const fromId = idOf(spec.fromKey)
        const toId = idOf(spec.toKey)
        if (fromId === null || toId === null) continue
        const created = await ModelRelation.create(
          {
            fromId,
            toId,
            label: spec.label,
            technology: textOrNull(spec.technology),
            interaction: spec.interaction ?? null,
            projectId: project.id,
            userId: project.userId,
          },
          { client: trx },
        )
        createdRelations.push(created)
      }
      for (const { fromKey, toKey, label, changes } of updateRelations) {
        const fromId = idOf(fromKey)
        const toId = idOf(toKey)
        const relation =
          fromId === null || toId === null
            ? undefined
            : relationByKey.get(relationKey(fromId, toId, label))
        if (!relation) continue
        relation.useTransaction(trx)
        if (changes.technology !== undefined) relation.technology = textOrNull(changes.technology)
        if (changes.interaction !== undefined) relation.interaction = changes.interaction
        await relation.save()
      }
      // The rows in hand are the model after the write: no second read under the lock.
      const after = [...byKey.values()].sort((a, b) => a.id - b.id)
      return {
        ok: true,
        value: {
          problems: extraction.problems,
          model: modelFromRows(after, [...relations, ...createdRelations]),
          modelRevision: after.reduce((highest, element) => Math.max(highest, element.revision), 0),
        },
      }
    },
    client,
  )
}

/**
 * Adds a whole model to an owned project (the import of an export file): its elements, their
 * parents, then its relations, under one check of the model as it would be after (with what the
 * project already holds) and one new revision. Answers the elements created by key.
 */
export function createModel(
  project: Project,
  model: ArchitectureModel,
  client?: TransactionClientContract,
): Promise<ModelWriteResult<Map<string, ModelElement>>> {
  return lockedWrite(
    project.id,
    DUPLICATE_KEY,
    async (trx) => {
      const elements = await projectElements(project.id, trx)
      const relations = await projectRelations(project.id, trx)
      if (elements.length + model.elements.length > MODEL_LIMITS.elements) return FULL
      if (relations.length + model.relations.length > MODEL_LIMITS.relations) return FULL
      const current = modelFromRows(elements, relations)
      const problems = blockingProblems({
        elements: [...current.elements, ...model.elements],
        relations: [...current.relations, ...model.relations],
      })
      if (problems.length) return invalid(problems)

      const created = new Map<string, ModelElement>()
      if (model.elements.length === 0 && model.relations.length === 0)
        return { ok: true, value: created }
      const revision = await nextModelRevision(trx)
      const byKey = new Map(elements.map((element) => [element.key, element]))
      for (const spec of model.elements) {
        const element = await ModelElement.create(
          {
            ...newElement(createdFields(spec)),
            projectId: project.id,
            userId: project.userId,
            revision,
          },
          { client: trx },
        )
        byKey.set(element.key, element)
        created.set(element.key, element)
      }
      for (const spec of model.elements) {
        const element = created.get(spec.key)
        const parent = spec.parentKey === undefined ? undefined : byKey.get(spec.parentKey)
        if (!element || !parent) continue
        element.useTransaction(trx)
        element.parentId = parent.id
        await element.save()
      }
      for (const spec of model.relations) {
        const from = byKey.get(spec.fromKey)
        const to = byKey.get(spec.toKey)
        if (!from || !to) continue
        await ModelRelation.create(
          {
            fromId: from.id,
            toId: to.id,
            label: spec.label,
            technology: textOrNull(spec.technology),
            interaction: spec.interaction ?? null,
            projectId: project.id,
            userId: project.userId,
          },
          { client: trx },
        )
      }
      return { ok: true, value: created }
    },
    client,
  )
}
