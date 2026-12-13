import { isDeepStrictEqual } from 'node:util'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  type ArchitectureModel,
  extractFromView,
  hydrateView,
  type ModelProblem,
  type UmlSpec,
  validateDiagram,
} from '@coreloom-uml/uml'
import Architecture from '#app/architectures/models/architecture'
import Diagram from '#app/diagrams/models/diagram'
import { checkDiagramValue } from '#app/diagrams/services/diagram-content'
import { modelEnabled } from '#app/model/services/model-flag'
import {
  keysChangedSince,
  projectElements,
  projectRelations,
  readProjectModel,
} from '#app/model/services/model-rows'
import { modelFromRows, writeViewChanges } from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'

/*
 * The views linked to the architecture model. An architecture's views are linked when it is in a
 * project, its `model_linked_at` is set and `architecture-model` is on for its OWNER (never the
 * reader: a share link has no reader account, and an API token's account is the owner). Then a C4
 * box or a sequence participant whose id is a key of the project's model is that element: every
 * read that serves a view's content hydrates it (`hydrateContent`), and the saves of a view's
 * content (`syncView`) write what they changed into the model, in the save's transaction, after
 * `diagram-content.ts` checked it. Nothing here rewrites another view or changes its version: the
 * other views show the new values at their next read. Otherwise a view is served and saved as
 * stored, exactly as without the model.
 */

/** The model a linked architecture's views are read through, loaded once per request. */
export type ViewLink = {
  projectId: number
  model: ArchitectureModel
  /** The highest element revision of the project when the model was read; null when empty. */
  modelRevision: number | null
}

/** Tells a refused save of a linked view (the model's problems) from a refused diagram. */
export const LinkedViewErrorCode = { InvalidModel: 'invalid_model' } as const

/** The body of a 422 for a save that would break the model: the model's problems. */
export function invalidLinkedView(problems: ModelProblem[]) {
  return {
    error: {
      message: 'This view would break the architecture model.',
      code: LinkedViewErrorCode.InvalidModel,
      problems,
    },
  }
}

/** The kinds of views the model links (decision 5): the others are never touched. */
const LINKED_KINDS: ReadonlySet<string> = new Set(['c4', 'sequence'])

/** Whether the views of `architecture` are linked. `owner` saves a query when it is at hand. */
export async function viewsLinked(architecture: Architecture, owner?: User): Promise<boolean> {
  if (architecture.projectId === null || architecture.modelLinkedAt === null) return false
  const user = owner?.id === architecture.userId ? owner : await User.find(architecture.userId)
  return user !== null && modelEnabled(user)
}

/**
 * The model of a project as `packages/uml` reads it, and its revision from the same rows: from one
 * snapshot (`readProjectModel`) outside a transaction, else read in `client`.
 */
export async function loadProjectModel(
  projectId: number,
  client?: TransactionClientContract,
): Promise<Omit<ViewLink, 'projectId'>> {
  const { elements, relations } = client
    ? {
        elements: await projectElements(projectId, client),
        relations: await projectRelations(projectId, client),
      }
    : await readProjectModel(projectId)
  return {
    model: modelFromRows(elements, relations),
    modelRevision: elements.length
      ? Math.max(...elements.map((element) => element.revision))
      : null,
  }
}

/** The model the views of `architecture` are read through, or null when they are not linked. */
export async function loadViewLink(
  architecture: Architecture,
  { owner, client }: { owner?: User; client?: TransactionClientContract } = {},
): Promise<ViewLink | null> {
  if (architecture.projectId === null || !(await viewsLinked(architecture, owner))) return null
  return {
    projectId: architecture.projectId,
    ...(await loadProjectModel(architecture.projectId, client)),
  }
}

/**
 * A view's content as the model says it reads: a linked C4 or sequence view hydrated, anything
 * else (no link, another kind, an empty view, content that no longer matches the schema) as is.
 */
export function hydrateContent<T extends UmlSpec | null>(content: T, link: ViewLink | null): T {
  if (!link || content === null || !LINKED_KINDS.has(content.kind)) return content
  const { diagram } = validateDiagram(content)
  return (diagram ? hydrateView(diagram, link.model) : content) as T
}

/**
 * The contents of stored views (of one or several architectures), each hydrated when its
 * architecture is linked; the model of a project is loaded once.
 */
export async function hydrateStoredViews(
  views: readonly Pick<Diagram, 'id' | 'architectureId' | 'content'>[],
): Promise<Map<number, UmlSpec | null>> {
  const architectureIds = [...new Set(views.map((view) => view.architectureId))]
  const architectures = architectureIds.length
    ? await Architecture.query().whereIn('id', architectureIds)
    : []
  const linkOf = new Map<number, ViewLink | null>()
  const models = new Map<number, Promise<Omit<ViewLink, 'projectId'>>>()
  for (const architecture of architectures) {
    const { projectId } = architecture
    if (projectId === null || !(await viewsLinked(architecture))) {
      linkOf.set(architecture.id, null)
      continue
    }
    const model = models.get(projectId) ?? loadProjectModel(projectId)
    models.set(projectId, model)
    linkOf.set(architecture.id, { projectId, ...(await model) })
  }
  return new Map(
    views.map((view) => [
      view.id,
      hydrateContent(view.content, linkOf.get(view.architectureId) ?? null),
    ]),
  )
}

/** What a save of a view locked: the architecture and, for a linked one, the project first. */
export type ViewSaveLock = { architecture: Architecture; project: Project | null }

/**
 * Locks what a save of a view of `owned` writes, in the one order every write under the model
 * takes: the project row (only when the views are linked), then the architecture row; the caller
 * locks the diagram rows next. `project` is set only when the views are still linked once locked
 * (an architecture moved or unlinked meanwhile saves as unlinked).
 */
export async function lockViewSave(
  owned: Architecture,
  owner: User | undefined,
  trx: TransactionClientContract,
): Promise<ViewSaveLock> {
  const linked = owned.projectId !== null && (await viewsLinked(owned, owner))
  const project =
    linked && owned.projectId !== null
      ? await Project.query({ client: trx }).where('id', owned.projectId).forUpdate().first()
      : null
  const architecture = await Architecture.query({ client: trx })
    .where('id', owned.id)
    .forUpdate()
    .firstOrFail()
  const stillLinked =
    project !== null && architecture.projectId === project.id && architecture.modelLinkedAt !== null
  return { architecture, project: stillLinked ? project : null }
}

/** The link of a locked save's answer, read in its transaction after the write. */
export async function linkOfLocked(
  project: Project | null,
  trx: TransactionClientContract,
): Promise<ViewLink | null> {
  return project ? { projectId: project.id, ...(await loadProjectModel(project.id, trx)) } : null
}

export type ViewSyncInput = {
  /** The view as it is saved, already checked by `diagram-content.ts`. */
  view: UmlSpec
  /**
   * What the save is compared with: the stored content the save replaces, or for an assistant
   * change the content its proposal was computed from; null for a new view.
   */
  base: UmlSpec | null
  /** The `modelRevision` the editor read the view at, when it sends one. */
  modelRevision?: number | null
}

export type ViewSyncResult =
  | { ok: true; problems: ModelProblem[] }
  | { ok: false; problems: ModelProblem[] }

const NO_SYNC: ViewSyncResult = { ok: true, problems: [] }

/** A stored view as the extraction reads it: null when it no longer matches the schema. */
function readable(content: UmlSpec | null): UmlSpec | null {
  return content === null ? null : validateDiagram(content).diagram
}

/**
 * Writes what a save of a linked view changed into the model, through `model-writes.ts` in the
 * save's transaction (`project` is the locked project of `lockViewSave`, null for a view that is
 * not linked, which writes nothing). Without `modelRevision`, the base is the stored content as is
 * (a tab opened before a model change and saved after a second one can still write back the first
 * value: the editor will send `modelRevision`). With it, the keys the model changed after that
 * revision write nothing (`staleKeys`), and the base is the stored content with the elements as
 * the model holds them now, which for every other key is what the editor was served (relations
 * stay as stored: they have no revision yet). An error problem refuses the save (`ok: false`);
 * the warnings come back.
 */
export async function syncView(
  project: Project | null,
  { view, base, modelRevision }: ViewSyncInput,
  trx: TransactionClientContract,
): Promise<ViewSyncResult> {
  if (!project || !LINKED_KINDS.has(view.kind)) return NO_SYNC
  const result = await writeViewChanges(
    project,
    async (model, inner) => {
      const stored = readable(base)
      if (modelRevision === undefined || modelRevision === null)
        return extractFromView(view, stored, model)
      const staleKeys = new Set(await keysChangedSince(project.id, modelRevision, inner))
      const served = stored && hydrateView(stored, { elements: model.elements, relations: [] })
      return extractFromView(view, served, model, { staleKeys })
    },
    trx,
  )
  if (result.ok) return { ok: true, problems: result.value }
  return { ok: false, problems: result.reason === 'invalid' ? result.problems : [] }
}

/**
 * Unlinks an architecture that leaves its project: each of its linked views is first rewritten
 * with its hydrated copy (`version + 1`, only when that changes it), so it keeps the names it
 * showed, then `model_linked_at` is cleared on `architecture` (saved by the caller). Locks the
 * project, the architecture and its diagrams, in that order, in the caller's transaction.
 */
export async function unlinkViews(
  architecture: Architecture,
  trx: TransactionClientContract,
): Promise<void> {
  const { project } = await lockViewSave(architecture, undefined, trx)
  const link = await linkOfLocked(project, trx)
  if (link) {
    const diagrams = await Diagram.query({ client: trx })
      .where('architectureId', architecture.id)
      .orderBy('id', 'asc')
      .forUpdate()
    for (const diagram of diagrams) {
      const hydrated = hydrateContent(diagram.content, link)
      if (hydrated === null || isDeepStrictEqual(hydrated, diagram.content)) continue
      const checked = checkDiagramValue(hydrated)
      if (!checked.diagram) continue
      diagram.useTransaction(trx)
      diagram.content = checked.diagram
      diagram.version += 1
      await diagram.save()
    }
  }
  architecture.modelLinkedAt = null
}
