// The text a view with no saved content opens with. Outside the model, the editor's template for
// its kind, a small example to start from. In an architecture linked to the project's model, a
// C4 or sequence view (the kinds the model reads, `linkedKeys`) opens empty instead: the template's
// boxes would show as the model's elements without being hydrated, and the first save would write
// them into the shared model. Pure.
import { isPlantUml, type UmlDiagramKind } from '@coreloom-uml/uml'

import type { DiagramFormat } from '@/components/diagram-editor'

/** A view's text and the format it is written in. */
export interface StartingText {
  value: string
  format: DiagramFormat
}

/** An empty diagram of each kind the model reads, in Mermaid. */
const EMPTY_MODEL_VIEWS: Partial<Record<UmlDiagramKind, string>> = {
  c4: 'C4Context',
  sequence: 'sequenceDiagram',
}

export function startingText(
  kind: UmlDiagramKind,
  modelLinked: boolean,
  templates: readonly { kind: UmlDiagramKind; text: string }[],
): StartingText {
  const empty = modelLinked ? EMPTY_MODEL_VIEWS[kind] : undefined
  if (empty !== undefined) return { value: empty, format: 'mermaid' }
  const template = templates.find((tpl) => tpl.kind === kind)?.text ?? ''
  return { value: template, format: isPlantUml(template) ? 'plantuml' : 'mermaid' }
}

/**
 * The editor's "New diagram" menu: a template per kind, each with the text a view of that kind
 * starts with (`startingText`), so that no example box enters the shared model from there either.
 */
export function newDiagramTemplates(
  modelLinked: boolean,
  templates: readonly { kind: UmlDiagramKind; text: string }[],
): { kind: UmlDiagramKind; text: string }[] {
  return templates.map(({ kind }) => ({
    kind,
    text: startingText(kind, modelLinked, templates).value,
  }))
}
