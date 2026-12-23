// Coreloom UI — DiagramWorkspace's shared model. What the workspace hands its diagram editor
// when the app shares a model between its views (a project's C4 model): the open view's linked
// elements and breadcrumb, the model's elements for the palette, the keys new boxes must not take,
// the "New diagram" templates, and the callbacks, told which view they come from. Without any of
// it, the editor gets nothing.
import type * as React from 'react'

import type {
  DiagramEditorProps,
  DiagramModelAddition,
  DiagramModelElement,
} from '@/components/diagram-editor'

/** The shared model's part of one view of the document. */
interface DiagramWorkspaceViewModel {
  /** Ids of the view's elements that belong to the app's shared model: each gets a mark. */
  linked?: readonly string[]
  /** Where the view sits among the others (the app's breadcrumb), above the editor's top bar. */
  breadcrumb?: React.ReactNode
}

/** The shared model's part of the workspace: the same for every view, each callback told which. */
interface DiagramWorkspaceModel {
  /** The menu's Open sheet on a linked element of the open view: its id and the view's. */
  onSheetOpen?: (id: string, viewId: string) => void
  /**
   * The menu's Remove from view on a linked element of the open view (and Delete or Cut taking
   * one out): the editor removes it from the view's text, then tells the app, which keeps it in
   * its model.
   */
  onRemoveFromView?: (id: string, viewId: string) => void
  /** A double click on a C4 software system or container, or Open detailed view: open what's inside. */
  onElementOpen?: (id: string, viewId: string) => void
  /** The elements of the app's model, in the editor's Model elements palette beside a C4 view. */
  modelElements?: readonly DiagramModelElement[]
  /** The palette added an element to the open view: what it added, and the view's id. */
  onModelElementAdd?: (added: DiagramModelAddition, viewId: string) => void
  /** Ids a box added with the drawing tools, pasted or duplicated must not take: the model's keys. */
  reservedIds?: readonly string[]
  /**
   * Starting points under the open view's "New diagram", as in DiagramEditor (empty C4 and
   * sequence views, say, so that no example box joins the model). Default: the editor's, one
   * example per diagram type.
   */
  templates?: DiagramEditorProps['templates']
}

type EditorModelProps = Pick<
  DiagramEditorProps,
  | 'linked'
  | 'breadcrumb'
  | 'onSheetOpen'
  | 'onRemoveFromView'
  | 'onElementOpen'
  | 'modelElements'
  | 'onModelElementAdd'
  | 'reservedIds'
  | 'templates'
>

/** The editor's shared-model props for one view: only those the app gave, callbacks told the view. */
function forViewModel(
  model: DiagramWorkspaceModel,
  view: DiagramWorkspaceViewModel & { id: string },
): EditorModelProps {
  const { onSheetOpen, onRemoveFromView, onElementOpen, onModelElementAdd } = model
  const viewId = view.id
  return {
    ...(view.linked ? { linked: view.linked } : {}),
    ...(view.breadcrumb != null ? { breadcrumb: view.breadcrumb } : {}),
    ...(model.modelElements ? { modelElements: model.modelElements } : {}),
    ...(model.reservedIds ? { reservedIds: model.reservedIds } : {}),
    ...(model.templates ? { templates: model.templates } : {}),
    ...(onSheetOpen ? { onSheetOpen: (id: string) => onSheetOpen(id, viewId) } : {}),
    ...(onRemoveFromView ? { onRemoveFromView: (id: string) => onRemoveFromView(id, viewId) } : {}),
    ...(onElementOpen ? { onElementOpen: (id: string) => onElementOpen(id, viewId) } : {}),
    ...(onModelElementAdd
      ? { onModelElementAdd: (added: DiagramModelAddition) => onModelElementAdd(added, viewId) }
      : {}),
  }
}

export { type DiagramWorkspaceModel, type DiagramWorkspaceViewModel, forViewModel }
