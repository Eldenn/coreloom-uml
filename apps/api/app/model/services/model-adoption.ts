import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  type AdoptionArchitectureInput,
  type AdoptionCollision,
  type AdoptionElement,
  type AdoptionPlan,
  type ArchitectureModel,
  adoptionPlan,
  extractFromView,
  MODEL_KEY_PATTERN,
  type ModelProblem,
  ModelRenameError,
  renameKeyInView,
  type UmlProblem,
  type UmlSpec,
} from '@coreloom-uml/uml'
import { DateTime } from 'luxon'
import Architecture from '#app/architectures/models/architecture'
import { relabelViewParts } from '#app/decisions/services/decision-writes'
import { convertArchitectureParts } from '#app/decisions/services/part-conversion'
import Diagram from '#app/diagrams/models/diagram'
import { checkDiagramValue } from '#app/diagrams/services/diagram-content'
import { touchArchitecture } from '#app/diagrams/services/owned-diagram'
import { AdoptionAction, AdoptionErrorCode } from '#app/model/constants/adoption'
import type ModelElement from '#app/model/models/model-element'
import { partLines, renameElementIds } from '#app/model/services/key-change'
import { loadProjectModel } from '#app/model/services/linked-views'
import { projectElements } from '#app/model/services/model-rows'
import { createElement, writeViewChanges } from '#app/model/services/model-writes'
import { indexViews } from '#app/model/services/view-index'
import Project from '#app/projects/models/project'

/*
 * The adoption of the views that existed before the model (or that moved into a project): an
 * architecture of a project whose `model_linked_at` is null is linked only here. The analysis
 * (`adoptionAnalysis`, `adoptionPlan` of `packages/uml`) writes nothing. The owner then settles
 * one item at a time (`applyAdoptionItem`): create an element a box proposes, link a box to the
 * model's element of its key, or rename an id in ONE view. No item is stored: the analysis is
 * computed again from the model and the views after each one, so an accepted item simply no
 * longer shows as open. Finally `linkArchitecture` links one architecture once no collision of the
 * plan (over every unlinked architecture of the project and the model) has a reading in its views:
 * its views are written back as a first save would (`extractFromView` with no base, so a box the
 * model already holds keeps the model's attributes), then indexed. A collision is always the
 * owner's to settle, even between two unlinked architectures: nothing here picks a reading for
 * them, and "the first linked wins" would be one.
 */

/** The kinds of views the model links (decision 5). */
const ADOPTED_KINDS = ['c4', 'sequence'] as const

const EMPTY_MODEL: ArchitectureModel = { elements: [], relations: [] }

type ArchitectureViews = { architecture: Architecture; diagrams: Diagram[] }

/** One unlinked architecture of the analysis, with the ids that block its link. */
export type AdoptionArchitecture = {
  architecture: Architecture
  viewCount: number
  collisions: string[]
}

export type AdoptionAnalysis = { plan: AdoptionPlan; architectures: AdoptionArchitecture[] }

/** The content of a stored view as it reads (`checkDiagramValue`), null when it no longer does. */
const readable = (diagram: Diagram): UmlSpec | null =>
  diagram.content === null ? null : checkDiagramValue(diagram.content).diagram

/** An architecture and its views as `adoptionPlan` reads them; an empty view is left out. */
function architectureInput({
  architecture,
  diagrams,
}: ArchitectureViews): AdoptionArchitectureInput {
  return {
    architectureId: String(architecture.id),
    architectureTitle: architecture.title,
    views: diagrams
      .filter((diagram) => diagram.content !== null)
      .map((diagram) => ({
        diagramId: String(diagram.id),
        title: diagram.title,
        content: readable(diagram),
      })),
  }
}

/**
 * The project's unlinked architectures with their C4 and sequence views, by id. The architecture
 * generated from the code is never adopted (its views are replaced at each map: linked, each new
 * map would rewrite the model), so it is left out.
 */
async function unlinkedArchitectures(
  projectId: number,
  trx?: TransactionClientContract,
): Promise<ArchitectureViews[]> {
  const architectures = await Architecture.query({ client: trx })
    .where('projectId', projectId)
    .whereNull('modelLinkedAt')
    .whereNull('generatedFrom')
    .orderBy('id', 'asc')
  if (!architectures.length) return []
  const diagrams = await Diagram.query({ client: trx })
    .whereIn(
      'architectureId',
      architectures.map((architecture) => architecture.id),
    )
    .whereIn('kind', [...ADOPTED_KINDS])
    .orderBy('id', 'asc')
  return architectures.map((architecture) => ({
    architecture,
    diagrams: diagrams.filter((diagram) => diagram.architectureId === architecture.id),
  }))
}

/**
 * The collisions of the plan that block `architectureId`: those with a reading drawn in one of its
 * views. The plan spans every unlinked architecture of the project and the model, so one id drawn
 * two ways by two unlinked architectures blocks both: linking either first would make its reading
 * the model's without the owner choosing it.
 */
const collisionsOf = (plan: AdoptionPlan, architectureId: number): AdoptionCollision[] =>
  plan.collisions.filter((collision) =>
    collision.variants.some((variant) =>
      variant.views.some((view) => view.architectureId === String(architectureId)),
    ),
  )

/** What adopting the project's unlinked architectures would do. Writes nothing. */
export async function adoptionAnalysis(project: Project): Promise<AdoptionAnalysis> {
  const { model } = await loadProjectModel(project.id)
  const unlinked = await unlinkedArchitectures(project.id)
  const inputs = unlinked.map(architectureInput)
  const plan = adoptionPlan({ model, architectures: inputs })
  return {
    plan,
    architectures: unlinked.map(({ architecture }, index) => {
      const input = inputs[index] as AdoptionArchitectureInput
      return {
        architecture,
        viewCount: input.views.length,
        collisions: collisionsOf(plan, architecture.id).map((collision) => collision.key),
      }
    }),
  }
}

/** The elements one view proposes on its own: what a `create` from that view takes. */
function drawnElements(view: UmlSpec): AdoptionElement[] {
  return adoptionPlan({
    model: EMPTY_MODEL,
    architectures: [
      {
        architectureId: '',
        architectureTitle: '',
        views: [{ diagramId: '', title: '', content: view }],
      },
    ],
  }).elements
}

// ── Items ───────────────────────────────────────────────────────────────────────────────────────

export type AdoptionItem = {
  action: AdoptionAction
  key: string
  diagramId?: number
  to?: string
}

type ItemRefusal =
  /** The view is not one of an unlinked architecture of the project (or the project is gone). */
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'full' }
  | { ok: false; reason: 'invalid'; problems: ModelProblem[] }
  | { ok: false; reason: 'invalid_view'; problems: UmlProblem[] }
  | { ok: false; reason: 'refused'; code: AdoptionErrorCode; message: string }

export type AdoptionItemResult =
  | { ok: true; element: ModelElement | null; view: { id: number; version: number } | null }
  | ItemRefusal

const NOT_FOUND = { ok: false, reason: 'not_found' } as const

const refused = (code: AdoptionErrorCode, message: string): ItemRefusal => ({
  ok: false,
  reason: 'refused',
  code,
  message,
})

/** A view of an unlinked architecture of the project, locked for a rewrite. */
type LockedView = { architecture: Architecture; diagram: Diagram; content: UmlSpec | null }

/**
 * A view of an architecture of the project not linked yet (a linked view's ids change only
 * through the key change), else null; a view of the generated architecture is never one. Given
 * `trx`, it locks, in the order of every write under the model, the project row, the view's
 * architecture and the view.
 */
async function unlinkedView(
  projectId: number,
  diagramId: number,
  trx?: TransactionClientContract,
): Promise<LockedView | null> {
  if (trx) await Project.query({ client: trx }).where('id', projectId).forUpdate().firstOrFail()
  const found = await Diagram.query({ client: trx }).where('id', diagramId).first()
  if (!found) return null
  const architectures = Architecture.query({ client: trx }).where('id', found.architectureId)
  const architecture = await (trx ? architectures.forUpdate() : architectures).first()
  if (
    !architecture ||
    architecture.projectId !== projectId ||
    architecture.modelLinkedAt !== null ||
    architecture.generatedFrom !== null
  )
    return null
  if (!trx) return { architecture, diagram: found, content: readable(found) }
  const diagram = await Diagram.query({ client: trx })
    .where('id', diagramId)
    .where('architectureId', architecture.id)
    .forUpdate()
    .firstOrFail()
  return { architecture, diagram, content: readable(diagram) }
}

/** Stores a rewritten view (`checkDiagramValue` again, `version + 1`) and touches its architecture. */
async function storeRewrite(
  { architecture, diagram }: LockedView,
  after: UmlSpec,
  trx: TransactionClientContract,
): Promise<{ ok: true; content: UmlSpec } | ItemRefusal> {
  const checked = checkDiagramValue(after)
  if (!checked.diagram) return { ok: false, reason: 'invalid_view', problems: checked.problems }
  diagram.useTransaction(trx)
  diagram.content = checked.diagram
  diagram.version += 1
  await diagram.save()
  await touchArchitecture(architecture)
  return { ok: true, content: checked.diagram }
}

const notDrawn = (key: string, title: string) =>
  refused(AdoptionErrorCode.NotDrawn, `The view "${title}" draws nothing with the id ${key}.`)

/**
 * The element a `create` makes: the one the views propose for `key`, or, with `diagramId`, the
 * one that view draws (for an id drawn as several things, the owner picks the view).
 */
async function proposedElement(
  project: Project,
  key: string,
  diagramId: number | undefined,
): Promise<{ ok: true; element: AdoptionElement } | ItemRefusal> {
  if (diagramId !== undefined) {
    const view = await unlinkedView(project.id, diagramId)
    if (!view) return NOT_FOUND
    const element = view.content && drawnElements(view.content).find((e) => e.key === key)
    return element ? { ok: true, element } : notDrawn(key, view.diagram.title)
  }
  const { plan } = await adoptionAnalysis(project)
  const element = plan.elements.find((candidate) => candidate.key === key)
  if (element && !element.inModel) return { ok: true, element }
  if (element)
    return refused(AdoptionErrorCode.NotProposed, `${key} is already an element of the model.`)
  if (plan.collisions.some((collision) => collision.key === key))
    return refused(
      AdoptionErrorCode.ChooseView,
      `${key} is drawn as different things: name the view to take it from, or rename it in a view.`,
    )
  return refused(
    AdoptionErrorCode.NotProposed,
    `No view of an unlinked architecture of this project proposes ${key}.`,
  )
}

/**
 * `create`: the element through `model-writes.ts`, under its parent when that is in the model.
 * The proposal is read before `createElement`'s transaction, not inside it: two items sent at the
 * same moment can both read the key as free, and the second then answers 422 (`duplicate_key`,
 * from the unique key) rather than writing twice.
 */
async function createItem(
  project: Project,
  key: string,
  diagramId: number | undefined,
): Promise<AdoptionItemResult> {
  const proposed = await proposedElement(project, key, diagramId)
  if (!proposed.ok) return proposed
  const { element } = proposed
  let parentId: number | null = null
  if (element.parentKey !== undefined) {
    const parent = (await projectElements(project.id)).find((e) => e.key === element.parentKey)
    if (!parent)
      return refused(
        AdoptionErrorCode.ParentFirst,
        `${key} is drawn in ${element.parentKey}, which is not in the model yet: create it first.`,
      )
    parentId = parent.id
  }
  const created = await createElement(project, {
    key: element.key,
    kind: element.kind,
    label: element.label,
    description: element.description ?? null,
    technology: element.technology ?? null,
    external: element.external ?? false,
    shape: element.shape ?? null,
    parentId,
  })
  if (!created.ok) return created
  return { ok: true, element: created.value, view: null }
}

/** The view with the label of the box (or system or container frame) `key` set to `label`. */
function relabelBox(view: UmlSpec, key: string, label: string): UmlSpec {
  if (view.kind !== 'c4') return view
  const boundaries = view.boundaries?.map((b) => (b.id === key ? { ...b, label } : b))
  return {
    ...view,
    elements: view.elements.map((e) => (e.id === key ? { ...e, label } : e)),
    ...(boundaries ? { boundaries } : {}),
  }
}

/**
 * The decision parts of an unlinked view follow a rewrite of it. Such a view is read as stored
 * (no reader hydrates it), so its parts are named without the model on both sides.
 */
function relabelUnlinkedParts(
  diagramId: number,
  before: UmlSpec,
  after: UmlSpec,
  trx: TransactionClientContract,
): Promise<void> {
  const models = { before: EMPTY_MODEL, after: EMPTY_MODEL }
  return relabelViewParts(new Map([[diagramId, partLines(before, after, models)]]), trx)
}

/**
 * `link`: without a view, nothing to write (the analysis already links a box drawn the model's
 * way); with one, the box of that view takes the model element's label (the owner says they are
 * the same thing), `version + 1`, and the view's decision parts named after the old label follow.
 * A box of another kind can't link: it is renamed instead.
 */
async function linkItem(
  project: Project,
  key: string,
  diagramId: number | undefined,
): Promise<AdoptionItemResult> {
  if (diagramId === undefined) {
    const { plan } = await adoptionAnalysis(project)
    const linked = plan.elements.some((e) => e.key === key && e.inModel)
    const element = linked && (await projectElements(project.id)).find((e) => e.key === key)
    if (element) return { ok: true, element, view: null }
    if (plan.collisions.some((collision) => collision.key === key))
      return refused(
        AdoptionErrorCode.ChooseView,
        `${key} is drawn as different things: name the view to link.`,
      )
    return refused(
      AdoptionErrorCode.NotInModel,
      `No view of an unlinked architecture draws ${key} as the model's element.`,
    )
  }
  return db.transaction(async (trx): Promise<AdoptionItemResult> => {
    const view = await unlinkedView(project.id, diagramId, trx)
    if (!view) return NOT_FOUND
    const drawn = view.content && drawnElements(view.content).find((e) => e.key === key)
    if (!view.content || !drawn) return notDrawn(key, view.diagram.title)
    const element = (await projectElements(project.id, trx)).find((e) => e.key === key)
    if (!element)
      return refused(AdoptionErrorCode.NotInModel, `${key} is not an element of the model.`)
    if (element.kind !== drawn.kind)
      return refused(
        AdoptionErrorCode.KindMismatch,
        `${key} is a ${element.kind} in the model but this view draws a ${drawn.kind}: rename it in this view.`,
      )
    if (drawn.label === element.label) return { ok: true, element, view: null }
    const stored = await storeRewrite(view, relabelBox(view.content, key, element.label), trx)
    if (!stored.ok) return stored
    await relabelUnlinkedParts(view.diagram.id, view.content, stored.content, trx)
    return { ok: true, element, view: { id: view.diagram.id, version: view.diagram.version } }
  })
}

/**
 * `rename`: the id `key` becomes `to` in ONE view of an unlinked architecture
 * (`renameKeyInView`, checked again, `version + 1`), with that view's code links, review findings
 * and decision parts, as a key change does for every linked view.
 */
async function renameItem(
  project: Project,
  key: string,
  diagramId: number,
  to: string,
): Promise<AdoptionItemResult> {
  return db.transaction(async (trx): Promise<AdoptionItemResult> => {
    const view = await unlinkedView(project.id, diagramId, trx)
    if (!view) return NOT_FOUND
    if (!view.content) return notDrawn(key, view.diagram.title)
    let after: UmlSpec
    try {
      after = renameKeyInView(view.content, key, to)
    } catch (error) {
      if (!(error instanceof ModelRenameError)) throw error
      return error.code === 'key_in_use'
        ? refused(
            AdoptionErrorCode.KeyInUse,
            `The view "${view.diagram.title}" already uses ${to} for another box.`,
          )
        : refused(
            AdoptionErrorCode.InvalidKey,
            `${to} is not a valid model key (${MODEL_KEY_PATTERN}, not a reserved word).`,
          )
    }
    // `renameKeyInView` gives the same object back when the view doesn't draw `key` (a contract
    // fixed by `uml-model-rename.test.ts`, "leaves a view that does not use the key unchanged").
    if (after === view.content) return notDrawn(key, view.diagram.title)
    const before = view.content
    const stored = await storeRewrite(view, after, trx)
    if (!stored.ok) return stored
    await renameElementIds([view.diagram.id], key, to, trx)
    await relabelUnlinkedParts(view.diagram.id, before, stored.content, trx)
    return { ok: true, element: null, view: { id: view.diagram.id, version: view.diagram.version } }
  })
}

const missing = (field: string, action: AdoptionAction) =>
  refused(AdoptionErrorCode.MissingField, `A ${action} item needs ${field}.`)

/** Applies one adoption item to an owned project. */
export function applyAdoptionItem(
  project: Project,
  item: AdoptionItem,
): Promise<AdoptionItemResult> {
  if (item.action === AdoptionAction.Create) return createItem(project, item.key, item.diagramId)
  if (item.action === AdoptionAction.Link) return linkItem(project, item.key, item.diagramId)
  if (item.diagramId === undefined) return Promise.resolve(missing('diagramId', item.action))
  if (item.to === undefined) return Promise.resolve(missing('to', item.action))
  return renameItem(project, item.key, item.diagramId, item.to)
}

// ── Link ────────────────────────────────────────────────────────────────────────────────────────

/** A view of the linked architecture that no longer reads: linked anyway, but not indexed. */
export type UnreadableViewProblem = {
  code: 'unreadable_view'
  severity: 'warning'
  message: string
  diagramId: number
}

/** A warning of the link: the write back's, or a view it could not read. */
export type ArchitectureLinkProblem = ModelProblem | UnreadableViewProblem

export type ArchitectureLinkResult =
  | { ok: true; problems: ArchitectureLinkProblem[] }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'not_in_project' }
  | { ok: false; reason: 'generated' }
  | { ok: false; reason: 'collisions'; collisions: AdoptionCollision[] }
  | { ok: false; reason: 'full' }
  | { ok: false; reason: 'invalid'; problems: ModelProblem[] }

type LinkRefusal = Exclude<ArchitectureLinkResult, { ok: true }>

/** Thrown inside the transaction to roll back the views written before a refused one. */
class LinkRefused extends Error {
  constructor(readonly result: LinkRefusal) {
    super('Architecture link refused')
  }
}

type LinkedView = { id: number; content: UmlSpec }

/**
 * Once linked, a view is read hydrated (`hydrateView`): a participant shows its element's label, a
 * box the model's attributes. The decision parts named after what the view showed before follow
 * what it shows now, though its content did not change.
 */
function relabelHydratedParts(
  views: readonly LinkedView[],
  model: ArchitectureModel,
  trx: TransactionClientContract,
): Promise<void> {
  const models = { before: EMPTY_MODEL, after: model }
  const relabels = new Map(
    views.map((view) => [view.id, partLines(view.content, view.content, models)]),
  )
  return relabelViewParts(relabels, trx)
}

/**
 * Links an owned architecture of a project to its model. One transaction, locked in the usual
 * order (the project, the architecture, its views):
 *
 * - refused (`collisions`) while the plan over every unlinked architecture of the project and the
 *   model, read again here, has a collision with a reading in one of its views (`collisionsOf`);
 * - each readable C4 and sequence view is written back as a first save (no base: new boxes become
 *   elements, a box the model holds keeps the model's attributes: the model is the authority for
 *   the plan's `differences`); a view that no longer reads is linked unindexed and reported
 *   (`unreadable_view`);
 * - `model_linked_at` is set, the views are indexed, and the decision parts follow the views as
 *   they now read hydrated (`relabelHydratedParts`).
 *
 * An architecture already linked answers its success with nothing written. Answers the warnings.
 */
export async function linkArchitecture(owned: Architecture): Promise<ArchitectureLinkResult> {
  const projectId = owned.projectId
  if (projectId === null) return { ok: false, reason: 'not_in_project' }
  try {
    return await db.transaction(async (trx): Promise<ArchitectureLinkResult> => {
      const project = await Project.query({ client: trx })
        .where('id', projectId)
        .forUpdate()
        .first()
      const architecture = await Architecture.query({ client: trx })
        .where('id', owned.id)
        .forUpdate()
        .first()
      if (!project || !architecture) return NOT_FOUND
      if (architecture.projectId !== project.id) return { ok: false, reason: 'not_in_project' }
      if (architecture.generatedFrom !== null) return { ok: false, reason: 'generated' }
      if (architecture.modelLinkedAt !== null) return { ok: true, problems: [] }
      const diagrams = await Diagram.query({ client: trx })
        .where('architectureId', architecture.id)
        .whereIn('kind', [...ADOPTED_KINDS])
        .orderBy('id', 'asc')
        .forUpdate()
      const input = architectureInput({ architecture, diagrams })
      // The other unlinked architectures, read under the project's lock that their saves take too.
      const others = (await unlinkedArchitectures(project.id, trx))
        .filter((other) => other.architecture.id !== architecture.id)
        .map(architectureInput)
      const { model } = await loadProjectModel(project.id, trx)
      const plan = adoptionPlan({ model, architectures: [input, ...others] })
      const collisions = collisionsOf(plan, architecture.id)
      if (collisions.length) return { ok: false, reason: 'collisions', collisions }

      const problems: ArchitectureLinkProblem[] = []
      const linked: LinkedView[] = []
      let modelAfter = model
      for (const view of input.views) {
        const content = view.content
        if (!content) {
          problems.push({
            code: 'unreadable_view',
            severity: 'warning',
            message: `The view "${view.title}" no longer reads: it is linked but draws nothing of the model until it is saved again.`,
            diagramId: Number(view.diagramId),
          })
          continue
        }
        const written = await writeViewChanges(
          project,
          async (current) => extractFromView(content, null, current),
          trx,
        )
        if (!written.ok) throw new LinkRefused(written)
        problems.push(...written.value.problems)
        modelAfter = written.value.model
        linked.push({ id: Number(view.diagramId), content })
      }
      architecture.modelLinkedAt = DateTime.now()
      await architecture.save()
      await indexViews(project.id, linked, trx)
      await relabelHydratedParts(linked, modelAfter, trx)
      // A part that now names exactly one linked element becomes that element.
      await convertArchitectureParts(architecture, trx)
      return { ok: true, problems }
    })
  } catch (error) {
    if (error instanceof LinkRefused) return error.result
    throw error
  }
}
