// The architecture editor's side of the project's model, shared by `EditorModelProvider` (which
// holds the open sheet) and the workspace's menus: "Open the sheet" on a linked element of a view
// (a C4 box or frame, or a sequence participant, whose id is a key of the model).
import * as React from 'react'

import type { DiagramContextAction, DiagramContextTarget } from '@/components/diagram-workspace'
import type { ArchitectureDetail } from '@/lib/architectures'
import { useT } from '@/lib/locale'
import type { ModelElement } from '@/lib/model'
import { linkedElementOf } from '@/model/linked-elements'

export type ContextActions = (target: DiagramContextTarget) => readonly DiagramContextAction[]

export interface EditorModel {
  /** Whether the architecture's views are linked to the model (and the flag is on). */
  linked: boolean
  diagrams: ArchitectureDetail['diagrams']
  elements: readonly ModelElement[]
  openSheet: (elementId: number) => void
  /** The entry's icon, given by the provider (this file draws nothing). */
  icon: React.ReactNode
}

export const EditorModelContext = React.createContext<EditorModel | null>(null)

/** The workspace's menu entries, with "Open the sheet" first on a linked element of a view. */
export function useModelContextActions(others: ContextActions): ContextActions {
  const t = useT().model
  const model = React.use(EditorModelContext)
  return (target) => {
    const rest = others(target)
    if (!model?.linked || target.type !== 'element') return rest
    const view = model.diagrams.find((d) => String(d.id) === target.viewId)
    const elementId = linkedElementOf(target.id, view?.content ?? null, model.elements)
    if (elementId === null) return rest
    const openSheet: DiagramContextAction = {
      label: t.openSheet,
      icon: model.icon,
      onSelect: () => {
        model.openSheet(elementId)
      },
    }
    return [openSheet, ...rest]
  }
}
