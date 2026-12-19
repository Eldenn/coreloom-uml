// The badge naming the architecture model element whose code links cover the opened node, shown
// beside the node's name. The element comes with the opened node
// (`GET /code-maps/:id/graph/nodes`, its `element`), not with the texts. Read only (O9 of the
// plan): no link and no action; the links are written from the element's sheet.
import { Badge } from '@/components/ui/badge'
import { useT } from '@/lib/locale'

export interface LinkedModelElement {
  id: number
  key: string
  label: string
}

export function ModelElementBadge({ element }: { element: LinkedModelElement | null | undefined }) {
  const t = useT().codeGraph.panel
  if (!element) return null
  return (
    <Badge variant="default" className="max-w-full">
      <span className="sr-only">{t.modelElement} </span>
      <span className="truncate font-sans">{element.label}</span>
    </Badge>
  )
}
