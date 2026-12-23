// The project's model around the architecture editor, for a linked architecture with the
// `architecture-model` flag on (`useEditorModel`): what coreloom-ui's workspace takes for it (each
// view's linked elements, the Model elements palette, the model's keys as reserved ids, Open sheet
// and Remove from view), the hint when a box drawn took another id because the model holds its
// key, and the element's sheet, in a side sheet over the editor, so the views being edited and
// their autosave stay where they are. A deletion or a key change from that sheet saves the views'
// pending changes first (`ViewRewriteGuardContext`).
import { parseDiagramText, type UmlParseResult, type UmlSpec } from '@coreloom-uml/uml'
import * as React from 'react'

import { DIAGRAM_TEMPLATES, type DiagramFormat } from '@/components/diagram-editor'
import type { DiagramWorkspaceModel } from '@/components/diagram-workspace'
import { toast } from '@/components/ui/sonner'
import type { ArchitectureDetail } from '@/lib/architectures'
import { newDiagramTemplates } from '@/lib/diagram-start'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'
import { type ModelElement, useProjectModel } from '@/lib/model'
import type { useDiagramAutosave } from '@/lib/use-diagram-autosave'
import {
  paletteElements,
  type ReservedClash,
  reservedClashes,
  viewLinked,
} from '@/model/editor-model'
import { EditorModelSheet } from '@/model/editor-model-sheet'
import { useDrillDown } from '@/model/use-drill-down'

type Autosave = ReturnType<typeof useDiagramAutosave>

/** A view's text, as the workspace shows it. */
interface ViewText {
  value: string
  format: DiagramFormat
}

/** Quiet time after the last change of a view before its new boxes are compared with the model. */
const CLASH_NOTICE_DELAY_MS = 1000

/** Each view's linked elements, worked out again only when its text or the model changes. */
function useLinkedOf(elements: readonly ModelElement[]) {
  // The last text read of each view, with the model it was read against: one entry per view.
  const [cache] = React.useState(
    () =>
      new Map<string, { elements: readonly ModelElement[]; textKey: string; linked: string[] }>(),
  )
  return (view: ViewText & { id: string }) => {
    const textKey = `${view.format}\n${view.value}`
    const entry = cache.get(view.id)
    if (entry?.elements === elements && entry.textKey === textKey) return entry.linked
    const linked = viewLinked(view.value, view.format, elements)
    cache.set(view.id, { elements, textKey, linked })
    return linked
  }
}

/**
 * The boxes that took another id because the model holds their key, pointed out once the view has
 * been quiet for a moment (so the ids typed on the way, `payments2` then `payments23`, are not),
 * against its text before that run of changes, and each id once per view.
 */
function useClashNotices(keys: readonly string[], notify: (clash: ReservedClash) => void) {
  /** Per view, its text before the changes not yet compared, and the diagram it reads now. */
  const [bursts] = React.useState(
    () => new Map<string, { before: ViewText; after: UmlSpec | null }>(),
  )
  const [notified] = React.useState(() => new Set<string>())
  const [changes, setChanges] = React.useState(0)
  const compare = React.useEffectEvent(() => {
    for (const [viewId, { before, after }] of bursts) {
      if (!after) continue
      const previous = parseDiagramText(before.value, before.format).diagram
      for (const clash of reservedClashes(previous, after, keys)) {
        const seen = `${viewId}\n${clash.id}`
        if (notified.has(seen)) continue
        notified.add(seen)
        notify(clash)
      }
    }
    bursts.clear()
  })
  React.useEffect(() => {
    if (changes === 0) return
    const timer = setTimeout(compare, CLASH_NOTICE_DELAY_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [changes])
  return (viewId: string, before: ViewText, result: UmlParseResult) => {
    // A text that does not read yet keeps the view's run open, with the diagram it last read.
    const burst = bursts.get(viewId)
    bursts.set(viewId, {
      before: burst?.before ?? before,
      after: result.diagram ?? burst?.after ?? null,
    })
    setChanges((n) => n + 1)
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
  const drill = useDrillDown(architecture, projectId, elements)

  const openSheet = (element: ModelElement) => {
    setClosedKey(element.key)
    setOpen(element.id)
  }
  // Whether or not the model is loaded: a view of a linked architecture is saved into it anyway.
  const templates = newDiagramTemplates(architecture.modelLinked, DIAGRAM_TEMPLATES)
  const workspace: DiagramWorkspaceModel = data
    ? {
        templates,
        modelElements: palette,
        reservedIds: keys,
        onSheetOpen: (id) => {
          const element = byKey(id)
          if (element) openSheet(element)
        },
        onRemoveFromView: (id) => {
          toast.message(t.removedFromView(byKey(id)?.label ?? id))
        },
        onElementOpen: drill.onElementOpen,
      }
    : { templates }
  const noticeClash = useClashNotices(keys, (clash) => {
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
  })

  return {
    /** The workspace's shared-model props: only "New diagram" for one outside the model. */
    workspace,
    /**
     * The views with their linked elements (the marks), for a linked architecture, and the open
     * one with the breadcrumb of the drill-down that led to it.
     */
    views: <V extends ViewText & { id: string; title: string }>(
      views: V[],
      activeId?: string,
    ): V[] =>
      data
        ? views.map((view) => ({
            ...view,
            linked: linkedOf(view),
            ...(view.id === activeId ? { breadcrumb: drill.breadcrumb(view.title) } : {}),
          }))
        : views,
    /**
     * The workspace's `onDiagramChange`: the autosave takes the view's new text, and a box drawn
     * in it that took another id because the model holds its key is pointed out a moment later,
     * with its sheet one click away.
     */
    onDiagramChange: (
      viewId: string,
      value: string,
      result: UmlParseResult,
      format: DiagramFormat,
    ) => {
      const diagram = architecture.diagrams.find((d) => String(d.id) === viewId)
      if (!diagram) return
      if (data) noticeClash(viewId, autosave.draftOf(diagram), result)
      autosave.onDiagramChange(diagram, value, result, format)
    },
    holdCanvas: setCanvasArea,
    sheet:
      projectId === null ? null : (
        <>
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
          {drill.dialog}
        </>
      ),
  }
}
