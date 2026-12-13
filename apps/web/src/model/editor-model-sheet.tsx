// An element's sheet over the architecture editor, in a side sheet, so the views being edited
// and their autosave stay where they are. Its deletion and key change go through `guard` (the
// autosave saves the views' pending changes first); once closed, the focus goes back to the
// drawing (`onClosed`).
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { useT } from '@/lib/locale'
import type { ModelElement } from '@/lib/model'
import { ElementSheet } from '@/model/element-sheet'
import { type ViewRewriteGuard, ViewRewriteGuardContext } from '@/model/view-rewrite-guard'

export function EditorModelSheet({
  projectId,
  elementId,
  elements,
  guard,
  onSelect,
  onClose,
  onClosed,
}: {
  projectId: number
  elementId: number | null
  elements: readonly ModelElement[]
  guard: ViewRewriteGuard
  onSelect: (elementId: number) => void
  onClose: () => void
  /** Once it has closed: the focus goes back to the drawing. */
  onClosed: () => void
}) {
  const t = useT().model
  const label = elements.find((e) => e.id === elementId)?.label ?? ''
  return (
    <Sheet
      open={elementId !== null}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <SheetContent
        className="w-full overflow-y-auto sm:max-w-xl"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          onClosed()
        }}
      >
        <SheetHeader>
          <SheetTitle>{label}</SheetTitle>
          <SheetDescription>{t.sheetDescription}</SheetDescription>
        </SheetHeader>
        {elementId !== null && (
          <div className="px-4 pb-6">
            <ViewRewriteGuardContext value={guard}>
              <ElementSheet
                projectId={projectId}
                elementId={elementId}
                elements={elements}
                onSelect={onSelect}
                onDeleted={onClose}
                renderTitle={() => null}
              />
            </ViewRewriteGuardContext>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
