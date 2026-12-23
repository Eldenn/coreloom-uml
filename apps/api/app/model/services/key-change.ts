import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  type ArchitectureModel,
  hydrateView,
  isModelKey,
  MODEL_KEY_PATTERN,
  type ModelProblem,
  ModelRenameError,
  renameKeyInView,
  type UmlProblem,
  type UmlSpec,
  umlParts,
} from '@coreloom-uml/uml'
import Architecture from '#app/architectures/models/architecture'
import DiagramCodeLink from '#app/code-maps/models/diagram-code-link'
import CodeReviewFinding from '#app/code-reviews/models/code-review-finding'
import { partKey, relabelViewParts } from '#app/decisions/services/decision-writes'
import Diagram from '#app/diagrams/models/diagram'
import { checkDiagramValue } from '#app/diagrams/services/diagram-content'
import { touchArchitecture } from '#app/diagrams/services/owned-diagram'
import type ModelElement from '#app/model/models/model-element'
import { projectElements, projectRelations } from '#app/model/services/model-rows'
import { modelFromRows, renameElementKey } from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'

/*
 * Changing an element's key: the only operation of the model that rewrites views, since the key is
 * the element's id in them. One transaction: the project row, then the linked architectures of the
 * project by id, then their C4 and sequence views by id are locked (the order of every write under
 * the model, so a concurrent save of a view waits rather than deadlocks), every view that links
 * the element is rewritten (`renameKeyInView`, checked again by `checkDiagramValue`, `version + 1`,
 * so a tab or a pending assistant change on it meets a conflict), with the code links, the review
 * findings and the decision parts of those views, then the element's key. Nothing is written when
 * anything is refused. Only views of linked architectures name the element: an unlinked one using
 * the same id is another thing and keeps it, and so does a C4 box of that id but another kind.
 */

export type KeyChangeResult =
  | { ok: true; element: ModelElement; views: { id: number; version: number }[] }
  | { ok: false; reason: 'not_found' }
  /** The new key is not a key, or the model already has it (or the rename breaks a rule). */
  | { ok: false; reason: 'invalid'; problems: ModelProblem[] }
  /** A view linking the element already uses the new one for another of its boxes. */
  | { ok: false; reason: 'key_in_use'; view: { id: number; title: string } }
  /** A rewritten view would no longer pass the shared schema. */
  | {
      ok: false
      reason: 'invalid_view'
      view: { id: number; title: string }
      problems: UmlProblem[]
    }

type Refused = Exclude<KeyChangeResult, { ok: true }>

/** Thrown inside the transaction to roll back what was written before a late refusal. */
class KeyChangeRefused extends Error {
  constructor(readonly result: Refused) {
    super('Key change refused')
  }
}

const LINKED_VIEW_KINDS = ['c4', 'sequence'] as const

const keyProblem = (code: 'invalid_key' | 'duplicate_key', key: string): ModelProblem => ({
  code,
  severity: 'error',
  key,
  message:
    code === 'invalid_key'
      ? `${key} is not a valid model key (${MODEL_KEY_PATTERN}, not a reserved word).`
      : `Another element of the model has the key ${key}.`,
})

/**
 * The new line of each part of a view whose line the rewrite changed, by `partKey`. Parts are
 * named as every reader names them, from the view hydrated (`before` with the model before,
 * `after` with the model after): a linked participant shows its element's label, so only parts of
 * boxes the model does not name can change. They are paired in drawing order; when the rewrite
 * merges two names (the lists differ in length), no part is renamed and the design review reports
 * the ones left behind.
 */
export function partLines(
  before: UmlSpec,
  after: UmlSpec,
  models: { before: ArchitectureModel; after: ArchitectureModel },
): Map<string, string> {
  const old = umlParts(hydrateView(before, models.before))
  const next = umlParts(hydrateView(after, models.after))
  const lines = new Map<string, string>()
  if (old.length !== next.length) return lines
  old.forEach((part, index) => {
    const renamed = next[index]
    if (renamed && renamed.type === part.type && renamed.label !== part.label)
      lines.set(partKey(part.type, part.label), renamed.label)
  })
  return lines
}

/** `model` with the element `oldKey` named `newKey`, in its parents and relation ends too. */
function renamedModel(model: ArchitectureModel, oldKey: string, newKey: string): ArchitectureModel {
  const name = (key: string) => (key === oldKey ? newKey : key)
  return {
    elements: model.elements.map((element) => ({
      ...element,
      key: name(element.key),
      ...(element.parentKey !== undefined ? { parentKey: name(element.parentKey) } : {}),
    })),
    relations: model.relations.map((relation) => ({
      ...relation,
      fromKey: name(relation.fromKey),
      toKey: name(relation.toKey),
    })),
  }
}

type Rewrite = { diagram: Diagram; before: UmlSpec; after: UmlSpec }

/** The views of the linked architectures that link `element`, rewritten, or why one can't be. */
async function rewrites(
  projectId: number,
  element: Pick<ModelElement, 'key' | 'kind'>,
  newKey: string,
  trx: TransactionClientContract,
): Promise<{ architectures: Architecture[]; rewrites: Rewrite[] } | Refused> {
  const architectures = await Architecture.query({ client: trx })
    .where('projectId', projectId)
    .whereNotNull('modelLinkedAt')
    .orderBy('id', 'asc')
    .forUpdate()
  if (!architectures.length) return { architectures, rewrites: [] }
  const diagrams = await Diagram.query({ client: trx })
    .whereIn(
      'architectureId',
      architectures.map((architecture) => architecture.id),
    )
    .whereIn('kind', [...LINKED_VIEW_KINDS])
    .orderBy('id', 'asc')
    .forUpdate()
  const out: Rewrite[] = []
  for (const diagram of diagrams) {
    // A view that no longer reads (saved before the API checked content) is left as it is.
    const before = diagram.content && checkDiagramValue(diagram.content).diagram
    if (!before) continue
    const view = { id: diagram.id, title: diagram.title }
    let renamed: UmlSpec
    try {
      renamed = renameKeyInView(before, element.key, newKey, element.kind)
    } catch (error) {
      if (error instanceof ModelRenameError && error.code === 'key_in_use')
        return { ok: false, reason: 'key_in_use', view }
      throw error
    }
    if (renamed === before) continue
    const checked = checkDiagramValue(renamed)
    if (!checked.diagram)
      return { ok: false, reason: 'invalid_view', view, problems: checked.problems }
    out.push({ diagram, before, after: checked.diagram })
  }
  return { architectures, rewrites: out }
}

/**
 * The code links and review findings of the rewritten views follow the element's new id (also
 * called by the adoption's rename in one view). Known gap: `replaceDiagramLinks` (code maps) does
 * not lock the view, so links it writes at the same moment as a key change can stay under the old
 * id; the owner re-links them.
 */
export async function renameElementIds(
  diagramIds: number[],
  oldKey: string,
  newKey: string,
  trx: TransactionClientContract,
) {
  // A link left under the new id (to a box since removed) for the same code key would collide.
  const moved = await DiagramCodeLink.query({ client: trx })
    .whereIn('diagramId', diagramIds)
    .where('elementId', oldKey)
  for (const link of moved)
    await DiagramCodeLink.query({ client: trx })
      .where('diagramId', link.diagramId)
      .where('elementId', newKey)
      .where('codeKey', link.codeKey)
      .delete()
  await DiagramCodeLink.query({ client: trx })
    .whereIn('diagramId', diagramIds)
    .where('elementId', oldKey)
    .update({ elementId: newKey })
  await CodeReviewFinding.query({ client: trx })
    .whereIn('diagramId', diagramIds)
    .where('elementId', oldKey)
    .update({ elementId: newKey })
}

/** Changes the key of an element of an owned project's model and every view that links it. */
export async function changeElementKey(
  project: Project,
  elementId: number,
  key: string,
): Promise<KeyChangeResult> {
  try {
    return await db.transaction(async (trx): Promise<KeyChangeResult> => {
      await Project.query({ client: trx }).where('id', project.id).forUpdate().firstOrFail()
      const elements = await projectElements(project.id, trx)
      const element = elements.find((candidate) => candidate.id === elementId)
      if (!element) return { ok: false, reason: 'not_found' }
      if (element.key === key) return { ok: true, element, views: [] }
      if (!isModelKey(key))
        return { ok: false, reason: 'invalid', problems: [keyProblem('invalid_key', key)] }
      if (elements.some((candidate) => candidate.key === key))
        return { ok: false, reason: 'invalid', problems: [keyProblem('duplicate_key', key)] }

      const oldKey = element.key
      const found = await rewrites(project.id, element, key, trx)
      if ('ok' in found) return found

      const modelBefore = modelFromRows(elements, await projectRelations(project.id, trx))
      const models = { before: modelBefore, after: renamedModel(modelBefore, oldKey, key) }
      const relabels = new Map<number, Map<string, string>>()
      for (const { diagram, before, after } of found.rewrites) {
        diagram.useTransaction(trx)
        diagram.content = after
        diagram.version += 1
        await diagram.save()
        relabels.set(diagram.id, partLines(before, after, models))
      }
      const diagramIds = found.rewrites.map(({ diagram }) => diagram.id)
      if (diagramIds.length) {
        await renameElementIds(diagramIds, oldKey, key, trx)
        await relabelViewParts(relabels, trx)
      }

      const written = await renameElementKey(project, element.id, key, trx)
      if (!written.ok) {
        const refused: Refused =
          written.reason === 'invalid'
            ? { ok: false, reason: 'invalid', problems: written.problems }
            : { ok: false, reason: 'not_found' }
        throw new KeyChangeRefused(refused)
      }
      const touched = new Set(found.rewrites.map(({ diagram }) => diagram.architectureId))
      for (const architecture of found.architectures)
        if (touched.has(architecture.id)) await touchArchitecture(architecture)

      return {
        ok: true,
        element: written.value,
        views: found.rewrites.map(({ diagram }) => ({ id: diagram.id, version: diagram.version })),
      }
    })
  } catch (error) {
    if (error instanceof KeyChangeRefused) return error.result
    throw error
  }
}
