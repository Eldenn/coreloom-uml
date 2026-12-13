// The project's model around the architecture editor, for a linked architecture with the
// `architecture-model` flag on: the model the menus read (`useModelContextActions`), and the sheet
// of the element they open, in a side sheet over the editor, so the views being edited and their
// autosave stay where they are.
import { FileTextIcon } from 'lucide-react'
import * as React from 'react'

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import type { ArchitectureDetail } from '@/lib/architectures'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'
import { useProjectModel } from '@/lib/model'
import { type EditorModel, EditorModelContext } from '@/model/editor-model-context'
import { ElementSheet } from '@/model/element-sheet'

export function EditorModelProvider({
  architecture,
  children,
}: {
  architecture: ArchitectureDetail
  children: React.ReactNode
}) {
  const t = useT().model
  const flag = useFeature('architecture-model')
  // The project whose model the views show: none unless the architecture is linked.
  const projectId = flag && architecture.modelLinked ? architecture.projectId : null
  const linked = projectId !== null
  const model = useProjectModel(projectId, linked)
  const [open, setOpen] = React.useState<number | null>(null)
  const elements = model.data?.elements ?? []
  const value: EditorModel = {
    linked,
    diagrams: architecture.diagrams,
    elements,
    openSheet: setOpen,
    icon: <FileTextIcon />,
  }
  const shown = projectId !== null && open !== null
  const label = elements.find((e) => e.id === open)?.label ?? ''
  return (
    <EditorModelContext value={value}>
      {children}
      <Sheet
        open={shown}
        onOpenChange={(next) => {
          if (!next) setOpen(null)
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{label}</SheetTitle>
            <SheetDescription>{t.sheetDescription}</SheetDescription>
          </SheetHeader>
          {shown && (
            <div className="px-4 pb-6">
              <ElementSheet
                projectId={projectId}
                elementId={open}
                elements={elements}
                onSelect={setOpen}
                onDeleted={() => {
                  setOpen(null)
                }}
                renderTitle={() => null}
              />
            </div>
          )}
        </SheetContent>
      </Sheet>
    </EditorModelContext>
  )
}
