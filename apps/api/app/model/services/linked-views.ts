import { isDeepStrictEqual } from 'node:util'
import logger from '@adonisjs/core/services/logger'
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
import { projectElements, projectRelations, readProjectModel } from '#app/model/services/model-rows'
import { modelFromRows, writeViewChanges } from '#app/model/services/model-writes'
import { unindexArchitecture } from '#app/model/services/view-index'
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
  /**
   * The highest element revision of the project when the model was read, 0 for an empty model;
   * `null` is kept for "not linked" in the outputs.
   */
  modelRevision: number | null
}

/** Tells a refused save of a linked view (the model's problems) from a refused diagram. */
export const LinkedViewErrorCode = { InvalidModel: 'invalid_model' } as const

/** The warning codes of a linked view's save that are not the model's own. */
export const LinkedViewWarningCode = {
  /**
   * A save forced over a newer version of the view would create elements under keys the stored
   * view no longer has, while it dropped keys of the model: most likely a key change since the
   * tab loaded, which the save would undo by creating the old key again.
   */
  RecreatedAfterKeyChange: 'recreated_after_key_change',
} as const

/** A warning a linked view's save answers that comes from the save itself, not `checkModel`. */
export type LinkedViewWarning = {
  code: (typeof LinkedViewWarningCode)[keyof typeof LinkedViewWarningCode]
  severity: 'warning'
  message: string
  keys: string[]
}

/** What a linked view's save answers in `modelProblems`. */
export type LinkedViewProblem = ModelProblem | LinkedViewWarning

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

/** Whether `architecture`'s owner has the model: `owner` saves a query when it is at hand. */
async function ownerHasModel(architecture: Architecture, owner?: User): Promise<boolean> {
  const user = owner?.id === architecture.userId ? owner : await User.find(architecture.userId)
  return user !== null && modelEnabled(user)
}

/** Whether the views of `architecture` are linked. `owner` saves a query when it is at hand. */
export async function viewsLinked(architecture: Architecture, owner?: User): Promise<boolean> {
  if (architecture.projectId === null || architecture.modelLinkedAt === null) return false
  return ownerHasModel(architecture, owner)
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
    modelRevision: elements.reduce((highest, element) => Math.max(highest, element.revision), 0),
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
 * architecture is linked; the model of a project is loaded once, and the flag evaluated once per
 * owner (`owner`, when the caller has it, is not read again).
 */
export async function hydrateStoredViews(
  views: readonly Pick<Diagram, 'id' | 'architectureId' | 'content'>[],
  owner?: User,
): Promise<Map<number, UmlSpec | null>> {
  const architectureIds = [...new Set(views.map((view) => view.architectureId))]
  const architectures = architectureIds.length
    ? await Architecture.query().whereIn('id', architectureIds)
    : []
  const linkOf = new Map<number, ViewLink | null>()
  const models = new Map<number, Promise<Omit<ViewLink, 'projectId'>>>()
  const flags = new Map<number, Promise<boolean>>()
  for (const architecture of architectures) {
    const { projectId } = architecture
    if (projectId === null || architecture.modelLinkedAt === null) {
      linkOf.set(architecture.id, null)
      continue
    }
    const flag = flags.get(architecture.userId) ?? ownerHasModel(architecture, owner)
    flags.set(architecture.userId, flag)
    if (!(await flag)) {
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
 * takes: the project row (for an architecture in a project whose owner has the model), then the
 * architecture row; the caller locks the diagram rows next. `project` is set only when the views
 * are linked as read once locked: `model_linked_at` and the project are read again under the lock,
 * so an architecture linked, moved or unlinked meanwhile saves as it now is.
 */
export async function lockViewSave(
  owned: Architecture,
  owner: User | undefined,
  trx: TransactionClientContract,
): Promise<ViewSaveLock> {
  const project =
    owned.projectId !== null && (await ownerHasModel(owned, owner))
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
  /**
   * Leaves to the model the elements changed after this revision, comparing with `base` as it is
   * (not hydrated): an undo, whose base is the content its accept wrote.
   */
  staleSince?: number | null
  /**
   * The save is forced over a newer stored version of the view (`base`): it warns when it would
   * create elements under keys that version no longer has (`recreated_after_key_change`).
   */
  forced?: boolean
}

export type ViewSyncResult =
  | {
      ok: true
      problems: LinkedViewProblem[]
      /** The model after the write, for the answer; null when nothing was synced. */
      link: ViewLink | null
    }
  | { ok: false; problems: ModelProblem[] }

const NO_SYNC: ViewSyncResult = { ok: true, problems: [], link: null }

/** A stored view as the extraction reads it: null when it no longer matches the schema. */
function readable(content: UmlSpec | null): UmlSpec | null {
  return content === null ? null : validateDiagram(content).diagram
}

/** The ids of a view's boxes that can be elements: C4 elements and frames, participants. */
function nodeIds(view: UmlSpec | null): Set<string> {
  if (view?.kind === 'c4')
    return new Set([...view.elements.map((e) => e.id), ...(view.boundaries ?? []).map((b) => b.id)])
  if (view?.kind === 'sequence') return new Set(view.participants.map((p) => p.id))
  return new Set()
}

/**
 * The keys a forced save would create that the newer stored view lost, when that view also has
 * keys of the model the save drops: the trace of a key change since the tab loaded.
 */
function recreatedKeys(
  view: UmlSpec,
  stored: UmlSpec | null,
  created: readonly string[],
  model: ArchitectureModel,
): string[] {
  const storedIds = nodeIds(stored)
  const sentIds = nodeIds(view)
  const modelKeys = new Set(model.elements.map((element) => element.key))
  const dropped = [...storedIds].some((id) => modelKeys.has(id) && !sentIds.has(id))
  if (!dropped) return []
  return created.filter((key) => !storedIds.has(key)).sort()
}

/**
 * Writes what a save of a linked view changed into the model, through `model-writes.ts` in the
 * save's transaction (`project` is the locked project of `lockViewSave`, null for a view that is
 * not linked, which writes nothing). Without `modelRevision`, the base is the stored content as is
 * (a tab opened before a model change and saved after a second one can still write back the first
 * value: the editor will send `modelRevision`). With it, the keys the model changed after that
 * revision write nothing (`staleKeys`, read from the rows the write loaded), and the base is the
 * stored content with the elements as the model holds them now, which for every other key is what
 * the editor was served (relations stay as stored: they have no revision yet). An error problem
 * refuses the save (`ok: false`); the warnings come back with the model after the write.
 */
export async function syncView(
  project: Project | null,
  { view, base, modelRevision, staleSince, forced = false }: ViewSyncInput,
  trx: TransactionClientContract,
): Promise<ViewSyncResult> {
  if (!project || !LINKED_KINDS.has(view.kind)) return NO_SYNC
  const stored = readable(base)
  let recreated: string[] = []
  const result = await writeViewChanges(
    project,
    async (model, _inner, { elements }) => {
      const changedSince = (revision: number) =>
        new Set(
          elements.filter((element) => element.revision > revision).map((element) => element.key),
        )
      const extraction =
        modelRevision !== undefined && modelRevision !== null
          ? extractFromView(
              view,
              stored && hydrateView(stored, { elements: model.elements, relations: [] }),
              model,
              { staleKeys: changedSince(modelRevision) },
            )
          : staleSince !== undefined && staleSince !== null
            ? extractFromView(view, stored, model, { staleKeys: changedSince(staleSince) })
            : extractFromView(view, stored, model)
      if (forced) {
        const created = extraction.createElements.map((element) => element.key)
        recreated = recreatedKeys(view, stored, created, model)
      }
      return extraction
    },
    trx,
  )
  if (!result.ok) return { ok: false, problems: result.reason === 'invalid' ? result.problems : [] }
  const { problems, model, modelRevision: revision } = result.value
  const warnings: LinkedViewWarning[] = recreated.length
    ? [
        {
          code: LinkedViewWarningCode.RecreatedAfterKeyChange,
          severity: 'warning',
          message: `This save created ${recreated.join(', ')} again, keys the view no longer had: an element's key may have changed since this view was loaded.`,
          keys: recreated,
        },
      ]
    : []
  return {
    ok: true,
    problems: [...problems, ...warnings],
    link: { projectId: project.id, model, modelRevision: revision },
  }
}

/**
 * The link of a save's answer: the model `syncView` left when it wrote, else read in the save's
 * transaction (a title-only save, a view of a kind the model does not link).
 */
export async function linkAfterSave(
  synced: ViewSyncResult | null,
  project: Project | null,
  trx: TransactionClientContract,
): Promise<ViewLink | null> {
  if (synced?.ok && synced.link) return synced.link
  return linkOfLocked(project, trx)
}

/**
 * Unlinks an architecture that leaves its project, in the caller's transaction: it locks the
 * project and the architecture (`lockViewSave`, which reads `model_linked_at` again under the
 * lock), then, when its views are linked, rewrites each with its hydrated copy (`version + 1`,
 * only when that changes it) so it keeps the names it showed, and clears `model_linked_at` in the
 * row and on `architecture`. A hydrated copy the schema refuses is logged and left out: that view
 * keeps its stored names.
 */
export async function unlinkViews(
  architecture: Architecture,
  trx: TransactionClientContract,
): Promise<void> {
  const { architecture: locked, project } = await lockViewSave(architecture, undefined, trx)
  architecture.modelLinkedAt = null
  if (locked.modelLinkedAt === null) return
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
      if (!checked.diagram) {
        logger.warn(
          {
            architectureId: architecture.id,
            diagramId: diagram.id,
            problemCount: checked.problems.length,
          },
          'unlinking an architecture: hydrated view refused by the schema, stored copy kept',
        )
        continue
      }
      diagram.useTransaction(trx)
      diagram.content = checked.diagram
      diagram.version += 1
      await diagram.save()
    }
  }
  await unindexArchitecture(architecture.id, trx)
  await Architecture.query({ client: trx })
    .where('id', architecture.id)
    .update({ modelLinkedAt: null })
}
