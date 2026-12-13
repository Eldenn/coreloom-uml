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
 * longer shows as open. Finally `linkArchitecture` links one architecture once it draws no id as
 * two things: its views are written back as a first save would (`extractFromView` with no base,
 * so a box the model already holds keeps the model's attributes), then indexed. A collision is
 * always the owner's to settle: nothing here picks a reading for them.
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

/** The project's unlinked architectures with their C4 and sequence views, by id. */
async function unlinkedArchitectures(projectId: number): Promise<ArchitectureViews[]> {
  const architectures = await Architecture.query()
    .where('projectId', projectId)
    .whereNull('modelLinkedAt')
    .orderBy('id', 'asc')
  if (!architectures.length) return []
  const diagrams = await Diagram.query()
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

/** The ids one architecture draws as different things, within itself or against the model. */
const collisionsOf = (model: ArchitectureModel, input: AdoptionArchitectureInput) =>
  adoptionPlan({ model, architectures: [input] }).collisions

/** What adopting the project's unlinked architectures would do. Writes nothing. */
export async function adoptionAnalysis(project: Project): Promise<AdoptionAnalysis> {
  const { model } = await loadProjectModel(project.id)
  const unlinked = await unlinkedArchitectures(project.id)
  const inputs = unlinked.map(architectureInput)
  return {
    plan: adoptionPlan({ model, architectures: inputs }),
    architectures: unlinked.map(({ architecture }, index) => {
      const input = inputs[index] as AdoptionArchitectureInput
      return {
        architecture,
        viewCount: input.views.length,
        collisions: collisionsOf(model, input).map((collision) => collision.key),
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
 * through the key change), else null. Given `trx`, it locks, in the order of every write under
 * the model, the project row, the view's architecture and the view.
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
  if (!architecture || architecture.projectId !== projectId || architecture.modelLinkedAt !== null)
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

/** `create`: the element through `model-writes.ts`, under its parent when that is in the model. */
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
 * `link`: without a view, nothing to write (the analysis already links a box drawn the model's
 * way); with one, the box of that view takes the model element's label (the owner says they are
 * the same thing), `version + 1`. A box of another kind can't link: it is renamed instead.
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
    if (after === view.content) return notDrawn(key, view.diagram.title)
    const before = view.content
    const stored = await storeRewrite(view, after, trx)
    if (!stored.ok) return stored
    await renameElementIds([view.diagram.id], key, to, trx)
    // An unlinked view is read as stored: its parts are named without the model.
    const models = { before: EMPTY_MODEL, after: EMPTY_MODEL }
    await relabelViewParts(
      new Map([[view.diagram.id, partLines(before, stored.content, models)]]),
      trx,
    )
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

export type ArchitectureLinkResult =
  | { ok: true; problems: ModelProblem[] }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'not_in_project' }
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

/**
 * Links an owned architecture of a project to its model, refused (`collisions`) while it draws
 * an id as different things or as other than the model's element of that key. One transaction,
 * locked in the usual order (the project, the architecture, its views): each readable C4 and
 * sequence view is written back as a first save (no base: new boxes become elements, a box the
 * model holds keeps the model's attributes), `model_linked_at` is set and the views are indexed.
 * An architecture already linked answers its success with nothing written. Answers the write
 * back's warnings (ids that are not keys among them).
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
      if (architecture.modelLinkedAt !== null) return { ok: true, problems: [] }
      const diagrams = await Diagram.query({ client: trx })
        .where('architectureId', architecture.id)
        .whereIn('kind', [...ADOPTED_KINDS])
        .orderBy('id', 'asc')
        .forUpdate()
      const input = architectureInput({ architecture, diagrams })
      const { model } = await loadProjectModel(project.id, trx)
      const collisions = collisionsOf(model, input)
      if (collisions.length) return { ok: false, reason: 'collisions', collisions }

      const problems: ModelProblem[] = []
      const indexed: { id: number; content: UmlSpec }[] = []
      for (const view of input.views) {
        const content = view.content
        if (!content) continue
        const written = await writeViewChanges(
          project,
          async (current) => extractFromView(content, null, current),
          trx,
        )
        if (!written.ok) throw new LinkRefused(written)
        problems.push(...written.value.problems)
        indexed.push({ id: Number(view.diagramId), content })
      }
      architecture.modelLinkedAt = DateTime.now()
      await architecture.save()
      await indexViews(project.id, indexed, trx)
      return { ok: true, problems }
    })
  } catch (error) {
    if (error instanceof LinkRefused) return error.result
    throw error
  }
}
