'use client'

// Coreloom UI — UmlDiagram model links. What a drawing shows for elements that belong to a model
// the app shares between several views (a project's C4 model, say): a small mark on the corner of
// each linked element, said in its accessible name and in a tooltip. With `onSheetOpen` the mark is
// a button that hands the element's id back (the app shows the element's sheet). The context
// menu's entries for these elements live in uml-diagram-context.tsx; the app passes the ids and
// the callbacks, the drawing fetches nothing.
import { Link2Icon } from 'lucide-react'
import * as React from 'react'

import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  AnnotationContext,
  type AnnotationLayer,
  BADGE_LOOK,
  BADGE_SPOT,
  useBadgeScale,
} from '@/components/ui/uml-diagram-annotations'
import { useCoreloomI18n } from '@/lib/i18n'
import type { UmlPoint, UmlSpec } from '@/lib/uml'
import { cn } from '@/lib/utils'

/**
 * The drag data of an element of the app's model dragged onto the drawing: its id. UmlDiagram
 * hands it to `onModelElementDrop`; the Diagram Editor's palette sets it.
 */
const UML_MODEL_DRAG_TYPE = 'application/x-coreloom-model-element'

interface ModelScope {
  /** Hands a linked element's id back when its mark is pressed; without it, marks are only drawn. */
  onSheetOpen: ((id: string) => void) | undefined
}

const ModelContext = React.createContext<ModelScope>({ onSheetOpen: undefined })

/**
 * Whether a double click (or the menu's Open detailed view) opens an element: a C4 software system
 * or container, the elements a lower-level view zooms into.
 */
function opensView(diagram: UmlSpec, id: string): boolean {
  if (diagram.kind !== 'c4') return false
  return diagram.elements.some(
    (e) => e.id === id && (e.kind === 'system' || e.kind === 'container'),
  )
}

/** The mark on a linked element's corner: a button when the app opens sheets, a mark otherwise. */
function LinkedMark({
  name,
  id,
  className,
  style,
}: {
  /** The element's name, for the button's accessible name. */
  name: string
  id: string
  className?: string
  style?: React.CSSProperties | undefined
}) {
  const t = useCoreloomI18n().messages.diagram.model
  const { onSheetOpen } = React.use(ModelContext)
  const look = cn(BADGE_LOOK, 'border-border-strong bg-card text-fg-secondary')
  return (
    <span data-slot="uml-linked" className={cn(BADGE_SPOT, className)} style={style}>
      <Tooltip>
        {onSheetOpen ? (
          <TooltipTrigger asChild>
            <Badge asChild variant="outline" className={look}>
              <button
                type="button"
                // React Flow must not start a drag or a pan from the mark.
                className="nodrag nopan cursor-pointer outline-none"
                aria-label={t.openSheetOf(name)}
                onClick={(event) => {
                  event.stopPropagation()
                  onSheetOpen(id)
                }}
              >
                <Link2Icon aria-hidden />
              </button>
            </Badge>
          </TooltipTrigger>
        ) : (
          // Said in the element's own accessible name: the mark is for the eye only.
          <TooltipTrigger asChild>
            <Badge variant="outline" className={look} aria-hidden>
              <Link2Icon />
            </Badge>
          </TooltipTrigger>
        )}
        <TooltipContent>{onSheetOpen ? t.markOpen : t.mark}</TooltipContent>
      </Tooltip>
    </span>
  )
}

/** What every canvas node receives: whether the element is linked to the app's model. */
interface LinkedProps {
  id: string
  data: {
    linked?: boolean | undefined
    node: { title: string; body?: string | undefined }
  }
}

/**
 * A node shape with its mark just outside the bottom right corner (an annotation's badge is on
 * the top right, a change's on the top left), keeping its size at every zoom.
 */
function withLinked<P extends LinkedProps>(Shape: React.ComponentType<P>) {
  function Linked(props: P) {
    const { linked, node } = props.data
    // Anchored by its top left corner, so it grows away from the box as the view zooms out.
    const scale = useBadgeScale('top left')
    return (
      <>
        <Shape {...props} />
        {linked && (
          <LinkedMark
            id={props.id}
            // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty title falls back too
            name={node.title || node.body || props.id}
            style={scale}
            className="top-[calc(100%-14px)] left-[calc(100%-14px)]"
          />
        )}
      </>
    )
  }
  return Linked
}

/** What a canvas does with the app's model: the marks' scope, and what a double click does. */
function modelCanvas(input: {
  diagram: UmlSpec
  preview: boolean
  linked?: readonly string[] | undefined
  onSheetOpen?: ((id: string) => void) | undefined
  onElementOpen?: ((id: string) => void) | undefined
  onModelElementDrop?:
    | ((id: string, position: UmlPoint, origin: (frame: string) => UmlPoint | null) => void)
    | undefined
  /** Opens the name field over an element (the double click's job otherwise). */
  rename: (id: string) => void
  /** A double click renames elements: it doesn't zoom. */
  renames: boolean
  /** Where a node sits on the drawing, in diagram coordinates (React Flow's absolute position). */
  positionOf: (id: string) => UmlPoint | null
}) {
  const { diagram, preview, onModelElementDrop, rename, positionOf } = input
  // The shared model is a C4 matter: other kinds ignore its props.
  const c4 = diagram.kind === 'c4'
  const onSheetOpen = c4 ? input.onSheetOpen : undefined
  const onElementOpen = c4 ? input.onElementOpen : undefined
  return {
    linked: c4 ? input.linked : undefined,
    scope: { onSheetOpen: preview ? undefined : onSheetOpen },
    onNodeDoubleClick: (_: unknown, node: { id: string }) => {
      if (onElementOpen && opensView(diagram, node.id)) onElementOpen(node.id)
      else rename(node.id)
    },
    // A double click that renames or opens elements doesn't zoom as well.
    zoomOnDoubleClick: !input.renames && onElementOpen === undefined,
    onDrop:
      onModelElementDrop &&
      ((id: string, position: UmlPoint) => {
        onModelElementDrop(id, position, positionOf)
      }),
  }
}

/** The annotations' and the model's scopes, for the marks on a canvas's nodes. */
function MarksScope({
  annotations,
  model,
  children,
}: {
  annotations: AnnotationLayer['scope']
  model: ModelScope
  children: React.ReactNode
}) {
  return (
    <AnnotationContext value={annotations}>
      <ModelContext value={model}>{children}</ModelContext>
    </AnnotationContext>
  )
}

export {
  LinkedMark,
  MarksScope,
  modelCanvas,
  ModelContext,
  type ModelScope,
  opensView,
  UML_MODEL_DRAG_TYPE,
  withLinked,
}
