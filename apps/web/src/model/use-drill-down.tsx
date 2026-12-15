// The drill-down of the editor of a linked architecture: a double click on a C4 system or
// container, or the menu's Open detailed view (coreloom-ui's `onElementOpen`), opens the project's
// view of the level below that draws it (`drillDown`, from the element's sheet's appearances),
// carrying the trail back in the address; else a system's generated containers; else it says no
// such view exists. The open view shows the trail as a breadcrumb (`ViewTrail`).
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import * as React from 'react'

import { toast } from '@/components/ui/sonner'
import type { ArchitectureDetail } from '@/lib/architectures'
import { useT } from '@/lib/locale'
import { elementSheetQueryOptions, type ModelElement } from '@/lib/model'
import { type GeneratedTarget, GeneratedViewDialog } from '@/model/generated-view-dialog'
import { drillDown, trailAfter } from '@/model/generated-views'
import { modelErrorMessage } from '@/model/model-errors'
import { ViewTrail } from '@/model/view-trail'

export function useDrillDown(
  architecture: ArchitectureDetail,
  projectId: number | null,
  elements: readonly ModelElement[],
) {
  const t = useT().model
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const trail =
    useSearch({ from: '/_authed/architectures/$id', select: (search) => search.trail }) ?? []
  const [generated, setGenerated] = React.useState<GeneratedTarget | null>(null)

  const onElementOpen = async (id: string, viewId: string) => {
    const element = elements.find((candidate) => candidate.key === id)
    if (projectId === null || !element) return
    try {
      const sheet = await queryClient.query(elementSheetQueryOptions(projectId, element.id))
      const target = drillDown(element, sheet.appearances, {
        architectureId: architecture.id,
        diagramId: Number(viewId),
      })
      if (target.to === 'nothing') {
        toast.message(t.generated.noLowerView(element.label))
        return
      }
      if (target.to === 'generated') {
        setGenerated({ kind: target.kind, systemKey: target.systemKey })
        return
      }
      const left = architecture.diagrams.find((diagram) => String(diagram.id) === viewId)
      const here = {
        architectureId: architecture.id,
        diagramId: Number(viewId),
        // An empty title would leave a crumb with no text.
        title: left?.title.trim() ? left.title : t.generated.viewFallback,
      }
      const next = trailAfter(trail, here, target.view)
      await navigate({
        to: '/architectures/$id',
        params: { id: target.view.architectureId },
        search: { diagram: target.view.diagramId, ...(next.length > 0 ? { trail: next } : {}) },
      })
    } catch (error) {
      toast.error(modelErrorMessage(error, t))
    }
  }

  return {
    onElementOpen: (id: string, viewId: string) => void onElementOpen(id, viewId),
    /** The breadcrumb of the open view, once a drill-down led to it. */
    breadcrumb: (current: string) =>
      trail.length > 0 ? <ViewTrail trail={trail} current={current} /> : undefined,
    dialog:
      projectId === null ? null : (
        <GeneratedViewDialog
          projectId={projectId}
          target={generated}
          onClose={() => setGenerated(null)}
        />
      ),
  }
}
