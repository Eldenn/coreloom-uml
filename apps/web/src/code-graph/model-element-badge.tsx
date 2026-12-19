// The place for the badge naming the architecture model element linked to a node's code, shown
// first beside the node's name. The element comes with the opened node
// (`GET /code-maps/:id/graph/nodes`, its `element`), not with the texts; this renders nothing until
// the sheet hands it over.
export interface LinkedModelElement {
  id: number
  key: string
  label: string
}

export function ModelElementBadge(_props: { element: LinkedModelElement | null | undefined }) {
  return null
}
