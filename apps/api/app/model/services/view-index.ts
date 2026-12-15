import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { linkedKeys, type UmlSpec } from '@coreloom-uml/uml'
import type Diagram from '#app/diagrams/models/diagram'
import { projectElements } from '#app/model/services/model-rows'

/*
 * `model_view_elements`: which views draw which elements of their project's model (`linkedKeys`
 * of `packages/uml`), read by the element's sheet. It is derived from the views and written only
 * here: by every content write of a view, in its transaction once the content and the model are
 * written (`indexViews`; an unlinked view loses its rows), by an architecture leaving its project
 * (`unindexArchitecture`), and by `node ace model:reindex` (`model-reindex.ts`). A model write
 * alone does not reindex: an element created with a key a view already draws unlinked (a sequence
 * participant), or a kind changed under a drawn box, shows at that view's next save or reindex.
 * The writes that must not miss a view (a deletion, a key change) read the views themselves.
 */

export const MODEL_VIEW_ELEMENTS = 'model_view_elements'

type IndexedView = Pick<Diagram, 'id' | 'content'>

/**
 * Rewrites the rows of `views` from their content: the elements of `projectId`'s model each one
 * links, none when `projectId` is null (the views are not linked). The caller holds the project's
 * lock when the views are linked, so no element it reads is deleted meanwhile, and passes content
 * that passed `diagram-content.ts`.
 */
export async function indexViews(
  projectId: number | null,
  views: readonly IndexedView[],
  trx: TransactionClientContract,
): Promise<void> {
  if (!views.length) return
  await trx
    .from(MODEL_VIEW_ELEMENTS)
    .whereIn(
      'diagram_id',
      views.map((view) => view.id),
    )
    .delete()
  if (projectId === null) return
  const elements = await projectElements(projectId, trx)
  if (!elements.length) return
  const idOf = new Map(elements.map((element) => [element.key, element.id]))
  const rows: { diagram_id: number; element_id: number }[] = []
  for (const view of views) {
    if (view.content === null) continue
    for (const key of linkedKeys(view.content as UmlSpec, { elements })) {
      const elementId = idOf.get(key)
      if (elementId !== undefined) rows.push({ diagram_id: view.id, element_id: elementId })
    }
  }
  if (rows.length) await trx.table(MODEL_VIEW_ELEMENTS).multiInsert(rows)
}

/** Removes the rows of every view of an architecture that is no longer linked. */
export async function unindexArchitecture(
  architectureId: number,
  trx: TransactionClientContract,
): Promise<void> {
  await trx
    .from(MODEL_VIEW_ELEMENTS)
    .whereIn(
      'diagram_id',
      trx.from('diagrams').where('architecture_id', architectureId).select('id'),
    )
    .delete()
}
