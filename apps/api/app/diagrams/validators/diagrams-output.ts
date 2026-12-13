import type { UmlProblem } from '@coreloom-uml/uml'
import type { DiagramFormat, DiagramKind } from '#app/diagrams/constants/diagram'
import type { DiagramContent } from '#app/diagrams/models/diagram'
import type { LinkedViewProblem } from '#app/model/services/linked-views'

/** JSON shape of a diagram, as sent to its owner and to share-link visitors. */
export type DiagramOutput = {
  id: number
  title: string
  kind: DiagramKind
  format: DiagramFormat
  /** The UML JSON (layout included), or null while the diagram is empty. */
  content: DiagramContent | null
  position: number
  version: number
  /**
   * The revision of the project's architecture model the content was read at, sent back with a
   * content save; null when the view is not linked to the model.
   */
  modelRevision: number | null
  updatedAt: string
}

/** A diagram as text, from `GET /architectures/:id/diagrams/:diagramId/source`. */
export type DiagramSourceOutput = {
  id: number
  kind: DiagramKind
  format: DiagramFormat
  /** The diagram written in `format`; an empty string while the diagram is empty. */
  source: string
  version: number
  /** As in `DiagramOutput`. */
  modelRevision: number | null
}

/** What `POST /uml/validate` found: the diagram it read, or null, and why. */
export type DiagramValidationOutput = {
  valid: boolean
  /** The format the text was read as (`json` for `content`); null when it couldn't be told. */
  format: DiagramFormat | null
  kind: DiagramKind | null
  /** The diagram as stored JSON, when it is valid. */
  diagram: DiagramContent | null
  problems: UmlProblem[]
}

/**
 * What a save of a view linked to the architecture model warns about: the model's warnings
 * (`ModelProblem`, e.g. `kind_mismatch`) and the save's own (`recreated_after_key_change`). Always
 * empty for a view that is not linked.
 */
export type DiagramModelProblems = LinkedViewProblem[]

/** `POST /architectures/:id/diagrams`: the new diagram, its text's problems, the model's. */
export type DiagramCreatedOutput = {
  diagram: DiagramOutput
  problems: UmlProblem[]
  modelProblems: DiagramModelProblems
}

/** `PATCH /architectures/:id/diagrams/:diagramId`: the diagram as saved, the model's warnings. */
export type DiagramSavedOutput = {
  diagram: DiagramOutput
  modelProblems: DiagramModelProblems
}

/** `PUT /architectures/:id/diagrams/:diagramId/source`: as a creation from text. */
export type DiagramSourceSavedOutput = DiagramCreatedOutput
