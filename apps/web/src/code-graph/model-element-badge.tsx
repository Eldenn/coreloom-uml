// The place for the badge naming the architecture model element linked to a node's code (#244),
// shown first beside the node's name. The texts' `element` is always null until links from model
// elements to code exist, so this renders nothing today: #244 fills it here, and nowhere else.
import type { CodeGraphText } from '@/lib/code-graph-view'

export function ModelElementBadge(_props: { element: CodeGraphText['element'] | undefined }) {
  return null
}
