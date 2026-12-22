import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  type LinkedRelationRef,
  linkedKeys,
  type ModelProblem,
  ModelRemoveError,
  relabelRelationInView,
  removeElementFromView,
  removeRelationFromView,
  type UmlProblem,
  type UmlSpec,
} from '@coreloom-uml/uml'
import Architecture from '#app/architectures/models/architecture'
import Diagram from '#app/diagrams/models/diagram'
import { checkDiagramValue, invalidDiagram } from '#app/diagrams/services/diagram-content'
import { touchArchitecture } from '#app/diagrams/services/owned-diagram'
import ModelElement from '#app/model/models/model-element'
import ModelElementCodeLink from '#app/model/models/model-element-code-link'
import ModelRelation from '#app/model/models/model-relation'
import {
  serializeModelElementRef,
  serializeModelRelation,
  serializeSheetRelations,
} from '#app/model/serializers/model-serializer'
import { readProjectModel } from '#app/model/services/model-rows'
import {
  deleteElement,
  deleteRelation,
  invalidModel,
  type RelationChanges,
  updateRelation,
} from '#app/model/services/model-writes'
import type {
  ModelElementImpactOutput,
  ModelImpactViewOutput,
  ModelRelationImpactOutput,
  RewrittenViewOutput,
} from '#app/model/validators/model-output'
import Project from '#app/projects/models/project'

/*
 * The writes of the model that rewrite views besides a key change (plan D13): deleting an element,
 * deleting a relation, changing a relation's label. A box or a relation left in a linked view
 * would join the model again at its next save (decision 3), so each is removed (or relabelled) in
 * every linked C4 and sequence view of the project that draws it (`removeElementFromView`,
 * `removeRelationFromView`, `relabelRelationInView` of `packages/uml`), checked again by
 * `checkDiagramValue`, with `version + 1` (a tab open on one meets the usual 409 at its next save),
 * in the transaction of the model write. Locks, in the order of every write under the model: the
 * project row, the linked architectures by id, their C4 and sequence views by id. Every linked
 * view is read, not only those `model_view_elements` lists: the index is derived, these writes
 * must not miss a view. Nothing is written when anything is refused. The impact routes run the
 * same rewrites without writing, for the sheet to say what an operation takes before it runs.
 */

type ViewRef = { id: number; title: string }

/** Why a rewriting write was refused (`not_found` and `invalid` come from `model-writes.ts`). */
export type ViewRewriteRefusal =
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'full' }
  | { ok: false; reason: 'invalid'; problems: ModelProblem[] }
  /** A step of that sequence still names the element. */
  | { ok: false; reason: 'in_use'; view: ViewRef }
  /** A rewritten view would no longer pass the shared schema. */
  | { ok: false; reason: 'invalid_view'; view: ViewRef; problems: UmlProblem[] }

export type ViewRewriteResult<T> =
  | { ok: true; value: T; views: RewrittenViewOutput[] }
  | ViewRewriteRefusal

/** Thrown inside the transaction to roll back what was written before a late refusal. */
class RewriteRefused extends Error {
  constructor(readonly result: ViewRewriteRefusal) {
    super('View rewrite refused')
  }
}

const LINKED_VIEW_KINDS = ['c4', 'sequence'] as const

/** A view of a linked architecture of the project, its content as it reads (`checkDiagramValue`). */
type LinkedView = { diagram: Diagram; architecture: Architecture; content: UmlSpec }

/**
 * The C4 and sequence views of the project's linked architectures, oldest first; locked in the
 * write order when `trx` is given (the caller holds the project's lock). A view whose content no
 * longer reads (saved before the API checked content) is left out, as by a key change.
 */
async function linkedViews(
  projectId: number,
  trx?: TransactionClientContract,
): Promise<LinkedView[]> {
  const architectures = Architecture.query({ client: trx })
    .where('projectId', projectId)
    .whereNotNull('modelLinkedAt')
    .orderBy('id', 'asc')
  const locked = trx ? await architectures.forUpdate() : await architectures
  if (!locked.length) return []
  const byId = new Map(locked.map((architecture) => [architecture.id, architecture]))
  const diagrams = Diagram.query({ client: trx })
    .whereIn('architectureId', [...byId.keys()])
    .whereIn('kind', [...LINKED_VIEW_KINDS])
    .orderBy('id', 'asc')
  const views: LinkedView[] = []
  for (const diagram of trx ? await diagrams.forUpdate() : await diagrams) {
    const content = diagram.content && checkDiagramValue(diagram.content).diagram
    const architecture = byId.get(diagram.architectureId)
    if (content && architecture) views.push({ diagram, architecture, content })
  }
  return views
}

type Rewrite = { view: LinkedView; after: UmlSpec }

/**
 * One view through `rewrite`: unchanged (null), rewritten and checked again, or refused when it
 * cannot be rewritten (`ModelRemoveError`) or would no longer pass the schema. Writes nothing:
 * the writes and the impact routes both go through it, so an impact never announces a view the
 * write would refuse.
 */
function planRewrite(
  view: LinkedView,
  rewrite: (content: UmlSpec) => UmlSpec,
): Rewrite | null | ViewRewriteRefusal {
  const ref = { id: view.diagram.id, title: view.diagram.title }
  let after: UmlSpec
  try {
    after = rewrite(view.content)
  } catch (error) {
    if (error instanceof ModelRemoveError) return { ok: false, reason: 'in_use', view: ref }
    throw error
  }
  if (after === view.content) return null
  const checked = checkDiagramValue(after)
  if (!checked.diagram)
    return { ok: false, reason: 'invalid_view', view: ref, problems: checked.problems }
  return { view, after: checked.diagram }
}

/** The views `rewrite` changes, refused at the first one `planRewrite` refuses. */
function planRewrites(
  views: readonly LinkedView[],
  rewrite: (content: UmlSpec) => UmlSpec,
): Rewrite[] | ViewRewriteRefusal {
  const out: Rewrite[] = []
  for (const view of views) {
    const planned = planRewrite(view, rewrite)
    if (planned === null) continue
    if ('ok' in planned) return planned
    out.push(planned)
  }
  return out
}

/** Writes the planned views (`version + 1`) and touches their architectures. */
async function writeRewrites(
  rewrites: readonly Rewrite[],
  trx: TransactionClientContract,
): Promise<RewrittenViewOutput[]> {
  const touched = new Map<number, Architecture>()
  for (const { view, after } of rewrites) {
    view.diagram.useTransaction(trx)
    view.diagram.content = after
    view.diagram.version += 1
    await view.diagram.save()
    touched.set(view.architecture.id, view.architecture)
  }
  for (const architecture of touched.values()) await touchArchitecture(architecture)
  return rewrites.map(({ view }) => ({ id: view.diagram.id, version: view.diagram.version }))
}

/**
 * Runs `work` under the project's lock; a `RewriteRefused` rolls everything back. Inside
 * `client` (an accepted proposal's transaction), as a savepoint of it.
 */
async function rewritingWrite<T>(
  project: Project,
  work: (trx: TransactionClientContract) => Promise<ViewRewriteResult<T>>,
  client?: TransactionClientContract,
): Promise<ViewRewriteResult<T>> {
  try {
    return await (client ?? db).transaction(async (trx) => {
      await Project.query({ client: trx }).where('id', project.id).forUpdate().firstOrFail()
      return work(trx)
    })
  } catch (error) {
    if (error instanceof RewriteRefused) return error.result
    throw error
  }
}

const isRefusal = <T>(value: T | ViewRewriteRefusal): value is ViewRewriteRefusal =>
  typeof value === 'object' && value !== null && 'ok' in value && value.ok === false

/**
 * The ends and label of a relation, as the views draw it, with each end's kind: a view rewrites
 * the relation only where it links both ends (same key and kind, `linkedKeys`).
 */
async function relationRef(
  relation: ModelRelation,
  client?: TransactionClientContract,
): Promise<LinkedRelationRef | null> {
  const ends = await ModelElement.query({ client }).whereIn('id', [relation.fromId, relation.toId])
  const byId = new Map(ends.map((element) => [element.id, element]))
  const from = byId.get(relation.fromId)
  const to = byId.get(relation.toId)
  return from && to
    ? {
        fromKey: from.key,
        toKey: to.key,
        label: relation.label,
        fromKind: from.kind,
        toKind: to.kind,
      }
    : null
}

/**
 * Deletes an element of an owned project's model (`deleteElement`: its relations and code links go
 * with it, its children lose their parent) and removes it from every linked view that draws it.
 * Refused (`in_use`) when a step of a sequence still names it.
 */
export function deleteElementEverywhere(
  project: Project,
  elementId: number,
): Promise<ViewRewriteResult<null>> {
  return rewritingWrite(project, async (trx) => {
    const element = await ModelElement.query({ client: trx })
      .where('projectId', project.id)
      .where('id', elementId)
      .first()
    if (!element) return { ok: false, reason: 'not_found' }
    const plan = planRewrites(await linkedViews(project.id, trx), (content) =>
      removeElementFromView(content, element),
    )
    if (isRefusal(plan)) return plan
    const views = await writeRewrites(plan, trx)
    const deleted = await deleteElement(project, element.id, trx)
    if (!deleted.ok) throw new RewriteRefused(deleted)
    return { ok: true, value: null, views }
  })
}

/**
 * Deletes a relation of an owned project's model and removes it from every view that draws it,
 * in `client` when given (an accepted `remove_relation` of a proposal).
 */
export function deleteRelationEverywhere(
  project: Project,
  relationId: number,
  client?: TransactionClientContract,
): Promise<ViewRewriteResult<null>> {
  return rewritingWrite(
    project,
    async (trx) => {
      const relation = await ModelRelation.query({ client: trx })
        .where('projectId', project.id)
        .where('id', relationId)
        .first()
      if (!relation) return { ok: false, reason: 'not_found' }
      const ref = await relationRef(relation, trx)
      const plan = ref
        ? planRewrites(await linkedViews(project.id, trx), (content) =>
            removeRelationFromView(content, ref),
          )
        : []
      if (isRefusal(plan)) return plan
      const views = await writeRewrites(plan, trx)
      const deleted = await deleteRelation(project, relation.id, trx)
      if (!deleted.ok) throw new RewriteRefused(deleted)
      return { ok: true, value: null, views }
    },
    client,
  )
}

/**
 * Changes a relation of an owned project's model (`updateRelation`); a new label is written into
 * every view that draws the relation. Its technology and interaction rewrite no view (hydration
 * puts the technology in; a view has no interaction).
 */
export function updateRelationEverywhere(
  project: Project,
  relationId: number,
  changes: RelationChanges,
): Promise<ViewRewriteResult<ModelRelation>> {
  return rewritingWrite(project, async (trx) => {
    const relation = await ModelRelation.query({ client: trx })
      .where('projectId', project.id)
      .where('id', relationId)
      .first()
    if (!relation) return { ok: false, reason: 'not_found' }
    const label = changes.label === undefined ? relation.label : (changes.label ?? '')
    const ref = label === relation.label ? null : await relationRef(relation, trx)
    const plan = ref
      ? planRewrites(await linkedViews(project.id, trx), (content) =>
          relabelRelationInView(content, ref, label),
        )
      : []
    if (isRefusal(plan)) return plan
    const updated = await updateRelation(project, relation.id, changes, trx)
    if (!updated.ok) return updated
    return { ok: true, value: updated.value, views: await writeRewrites(plan, trx) }
  })
}

const impactView = ({ diagram, architecture }: LinkedView): ModelImpactViewOutput => ({
  architectureId: architecture.id,
  architectureTitle: architecture.title,
  diagramId: diagram.id,
  title: diagram.title,
  kind: diagram.kind,
  version: diagram.version,
})

/**
 * What deleting an element of an owned project's model takes, and which views a key change
 * rewrites, read from one snapshot of the model and the views as they are (nothing is locked:
 * the write checks again). Null when the element is not the project's.
 */
export async function elementImpact(
  project: Project,
  elementId: number,
): Promise<ModelElementImpactOutput | null> {
  const { elements, relations } = await readProjectModel(project.id)
  const element = elements.find((candidate) => candidate.id === elementId)
  if (!element) return null
  const views = await linkedViews(project.id)
  // Through the delete's own `planRewrite`: a view it would refuse (a step names the element, or
  // the rewritten view fails the schema) is listed `removable: false`.
  const removed: ModelElementImpactOutput['deletion']['views'] = []
  for (const view of views) {
    const planned = planRewrite(view, (content) => removeElementFromView(content, element))
    if (planned !== null) removed.push({ ...impactView(view), removable: !('ok' in planned) })
  }
  const byId = new Map(elements.map((candidate) => [candidate.id, candidate]))
  const { outgoing, incoming } = serializeSheetRelations(element, relations, byId)
  const codeLinks = await ModelElementCodeLink.query()
    .where('modelElementId', element.id)
    .orderBy('id', 'asc')
  return {
    element: serializeModelElementRef(element),
    deletion: {
      views: removed,
      // A relation from the element to itself is listed once.
      relations: [...outgoing, ...incoming.filter((relation) => relation.fromId !== element.id)],
      children: elements
        .filter((candidate) => candidate.parentId === element.id)
        .map(serializeModelElementRef),
      codeLinks: codeLinks.map(({ id, codeKeyPattern, match }) => ({ id, codeKeyPattern, match })),
    },
    keyChange: {
      views: views
        .filter((view) => linkedKeys(view.content, { elements: [element] }).has(element.key))
        .map(impactView),
    },
  }
}

/** The views that draw a relation of an owned project's model; null when it is not the project's. */
export async function relationImpact(
  project: Project,
  relationId: number,
): Promise<ModelRelationImpactOutput | null> {
  const relation = await ModelRelation.query()
    .where('projectId', project.id)
    .where('id', relationId)
    .first()
  if (!relation) return null
  const ref = await relationRef(relation)
  const views = ref ? await linkedViews(project.id) : []
  return {
    relation: serializeModelRelation(relation),
    views: views
      .filter((view) => ref && planRewrite(view, (c) => removeRelationFromView(c, ref)) !== null)
      .map(impactView),
  }
}

/**
 * The answer to a refused rewriting write: 404 (`notFound`), 409 naming the view a step of which
 * still names the element, or 422 with the model's or the view's problems.
 */
export function answerRefusedRewrite(
  response: HttpContext['response'],
  result: ViewRewriteRefusal,
  notFound: { error: { message: string } },
) {
  if (result.reason === 'invalid')
    return response.unprocessableEntity(invalidModel(result.problems))
  if (result.reason === 'invalid_view')
    return response.unprocessableEntity(invalidDiagram(result.problems))
  if (result.reason === 'in_use') {
    return response.conflict({
      error: {
        message: `A step of the view "${result.view.title}" still names this element: remove those steps there first.`,
        diagramId: result.view.id,
      },
    })
  }
  return response.notFound(notFound)
}
