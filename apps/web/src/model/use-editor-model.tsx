// The project's model around the architecture editor, for a linked architecture with the
// `architecture-model` flag on (`useEditorModel`): what coreloom-ui's workspace takes for it (each
// view's linked elements, the Model elements palette, the model's keys as reserved ids, Open sheet
// and Remove from view), the hint when a box drawn took another id because the model holds its
// key, and the element's sheet, in a side sheet over the editor, so the views being edited and
// their autosave stay where they are. A deletion or a key change from that sheet saves the views'
// pending changes first (`ViewRewriteGuardContext`).
import { parseDiagramText, type UmlParseResult } from '@coreloom-uml/uml'
import * as React from 'react'

import type { DiagramFormat } from '@/components/diagram-editor'
import type { DiagramWorkspaceModel } from '@/components/diagram-workspace'
import { toast } from '@/components/ui/sonner'
import type { ArchitectureDetail } from '@/lib/architectures'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'
import { type ModelElement, useProjectModel } from '@/lib/model'
import type { useDiagramAutosave } from '@/lib/use-diagram-autosave'
import { paletteElements, reservedClashes, viewLinked } from '@/model/editor-model'
import { EditorModelSheet } from '@/model/editor-model-sheet'

type Autosave = ReturnType<typeof useDiagramAutosave>

/** A view's text, as the workspace shows it. */
interface ViewText {
  value: string
  format: DiagramFormat
}

/** Each view's linked elements, worked out again only when its text or the model changes. */
function useLinkedOf(elements: readonly ModelElement[]) {
  // One cache per model (a view's marks follow the model's keys and kinds), filled as views read.
  const [cache] = React.useState(
    () => new WeakMap<readonly ModelElement[], Map<string, string[]>>(),
  )
  return (view: ViewText) => {
    const byText = cache.get(elements) ?? new Map<string, string[]>()
    cache.set(elements, byText)
    const textKey = `${view.format}\n${view.value}`
    const linked = byText.get(textKey) ?? viewLinked(view.value, view.format, elements)
    byText.set(textKey, linked)
    return linked
  }
}

/** The element's box in the open view if it is still there, else the drawing itself. */
function focusDrawing(area: HTMLElement | null, key: string | null) {
  if (!area) return
  const box =
    key === null
      ? null
      : area.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(key)}"]`)
  const target = box ?? area.querySelector<HTMLElement>('.react-flow')
  target?.focus()
}

export function useEditorModel(architecture: ArchitectureDetail, autosave: Autosave) {
  const t = useT().model
  const flag = useFeature('architecture-model')
  // The project whose model the views show: none unless the architecture is linked.
  const projectId = flag && architecture.modelLinked ? architecture.projectId : null
  const model = useProjectModel(projectId, projectId !== null)
  /** The element whose sheet is open; its key stays known once closed, for the focus. */
  const [open, setOpen] = React.useState<number | null>(null)
  const [closedKey, setClosedKey] = React.useState<string | null>(null)
  /** Holds the drawing (a callback ref): the focus goes back there when the sheet closes. */
  const [canvasArea, setCanvasArea] = React.useState<HTMLDivElement | null>(null)
  const data = projectId === null ? undefined : model.data
  const elements = React.useMemo(() => data?.elements ?? [], [data])
  const linkedOf = useLinkedOf(elements)
  const palette = React.useMemo(() => (data ? paletteElements(data) : []), [data])
  const keys = React.useMemo(() => elements.map((element) => element.key), [elements])
  const byKey = (key: string) => elements.find((element) => element.key === key)

  const openSheet = (element: ModelElement) => {
    setClosedKey(element.key)
    setOpen(element.id)
  }
  const workspace: DiagramWorkspaceModel = data
    ? {
        modelElements: palette,
        reservedIds: keys,
        onSheetOpen: (id) => {
          const element = byKey(id)
          if (element) openSheet(element)
        },
        onRemoveFromView: (id) => {
          toast.message(t.removedFromView(byKey(id)?.label ?? id))
        },
      }
    : {}
  const noticeClashes = (before: ViewText, result: UmlParseResult) => {
    if (!data || !result.diagram) return
    const previous = parseDiagramText(before.value, before.format).diagram
    for (const clash of reservedClashes(previous, result.diagram, keys)) {
      const element = byKey(clash.key)
      const action = element && {
        label: t.openSheet,
        onClick: () => {
          openSheet(element)
        },
      }
      toast.message(t.alreadyInModel(clash.label, clash.key), {
        description: t.alreadyInModelHint,
        ...(action ? { action } : {}),
      })
    }
  }

  return {
    /** The workspace's shared-model props: none for an architecture outside the model. */
    workspace,
    /** The views with their linked elements (the marks), for a linked architecture. */
    views: <V extends ViewText>(views: V[]): V[] =>
      data ? views.map((view) => ({ ...view, linked: linkedOf(view) })) : views,
    /**
     * The workspace's `onDiagramChange`: the autosave takes the view's new text, once a box drawn
     * in it that took another id because the model holds its key has been pointed out, with its
     * sheet one click away.
     */
    onDiagramChange: (
      viewId: string,
      value: string,
      result: UmlParseResult,
      format: DiagramFormat,
    ) => {
      const diagram = architecture.diagrams.find((d) => String(d.id) === viewId)
      if (!diagram) return
      noticeClashes(autosave.draftOf(diagram), result)
      autosave.onDiagramChange(diagram, value, result, format)
    },
    holdCanvas: setCanvasArea,
    sheet:
      projectId === null ? null : (
        <EditorModelSheet
          projectId={projectId}
          elementId={open}
          elements={elements}
          guard={autosave.afterSaving}
          onSelect={(elementId) => {
            const element = elements.find((candidate) => candidate.id === elementId)
            if (element) openSheet(element)
          }}
          onClose={() => {
            setOpen(null)
          }}
          onClosed={() => {
            focusDrawing(canvasArea, closedKey)
          }}
        />
      ),
  }
}
