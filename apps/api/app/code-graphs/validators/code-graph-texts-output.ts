import type { CodeTextKind, CodeTextOrigin } from '#app/code-graphs/constants/code-graph-texts'

/** One text of the code graph, as the routes answer it. */
export type CodeGraphTextOutput = {
  id: number
  kind: CodeTextKind
  /** The code key it is about: the graph's module key, or the process's key. */
  key: string
  name: string
  sentence: string
  origin: CodeTextOrigin
  /** The structure it was written from is no longer the graph's: offered for a new pass. */
  stale: boolean
  /** The provider kind and model that wrote it; null for a text the owner wrote. */
  provider: { kind: string; model: string } | null
  updatedAt: string
  /**
   * The architecture model element linked to this code, whose name the screen shows first. Always
   * null until links from model elements to code exist (#244): they fill it here, in
   * `serializeCodeGraphText`, and nowhere else. There is no third text.
   */
  element: null
}

/**
 * `GET /code-maps/:id/graph/texts`: the project's texts for the modules and processes of this
 * map's graph (a text of a key the graph no longer holds is kept but not listed), and the keys
 * that have none yet.
 */
export type CodeGraphTextsOutput = {
  codeMapId: number
  texts: CodeGraphTextOutput[]
  missing: { modules: string[]; processes: string[] }
}

/** `POST /code-maps/:id/graph/texts`: what this pass wrote. */
export type CodeGraphTextsWrittenOutput = {
  codeMapId: number
  written: CodeGraphTextOutput[]
  /**
   * Keys asked for and not written: unknown to the graph, written by the owner, up to date, left
   * out of the prompt by its size, or not answered by the model.
   */
  skipped: number
}

/** `PATCH /code-graph-texts/:id` */
export type CodeGraphTextUpdatedOutput = { text: CodeGraphTextOutput }
