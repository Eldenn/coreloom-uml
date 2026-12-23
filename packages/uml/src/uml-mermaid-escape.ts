// Coreloom UML — the texts of a diagram as Mermaid must not read them. Our Mermaid reader takes
// `%%` as a comment to the end of the line; Mermaid itself drops a line that starts with `%%`, takes
// `%%{…}` out as a directive wherever it is, and refuses `%%` in an entity's label. So a run of two
// or more `%` is written with Mermaid's entity code, `#37;`, which Mermaid shows as `%`; a lone `%`
// is safe and kept as it is.
// Checked against Mermaid 12.4.1's renderer, position by position. Entity codes do not work in three
// places, where `%%` is written as it is:
//   - the front-matter `title:` (`titleBlock`), which is YAML and holds no comment;
//   - the label, description and technology of a C4 element, which are quoted: neither reader looks
//     for a comment in quotes. Mermaid shows a code there as typed, so the two texts still encoded
//     (`%%{`, which it would take out, and a literal `#37;`) are shown with their codes;
//   - a flowchart id, where Mermaid refuses a code. Only an id holding `%%{` is encoded.
// Mermaid can also wrap the label of a sequence block in the middle of a code (`alt x%%%`).
import type { C4Element, UmlSpec } from './uml.ts'
import type { ActivityDiagram } from './uml-elements.ts'
import type { MermaidSpec } from './uml-mermaid.ts'
import { mapDiagram } from './uml-text.ts'

const PERCENT = '#37;'

/**
 * A `#37;` already in a text is written `#35;37#59;` (`#` and `;` encoded: a sequence diagram stops
 * at the first and a class label at the second), and one already written so gets one more `35;`.
 * Every other code (`#35;`, `#59;`, `#quot;`, `#9829;`) is written and read as it is.
 */
const LITERAL_PERCENT = '#35;37#59;'
const LITERAL = /#37;|#35;(?=(?:35;)*37#59;)/g
const WRITTEN = /#37;|#35;((?:35;)*)37#59;/g

function escapeLiterals(text: string): string {
  return text.replace(LITERAL, (code) => (code === PERCENT ? LITERAL_PERCENT : '#35;35;'))
}

/** A text neither Mermaid nor our reader takes for a comment or a directive. */
function escapeMermaidText(text: string): string {
  return escapeLiterals(text).replace(/%{2,}/g, (run) => PERCENT.repeat(run.length))
}

/** A quoted text whose entity codes Mermaid does not decode: only what starts a directive changes. */
function escapeC4ElementText(text: string): string {
  return escapeLiterals(text).replace(/%{2,}/g, (run, at: number, whole: string) =>
    whole[at + run.length] === '{' ? PERCENT.repeat(run.length) : run,
  )
}

/** The text that was escaped; in text written by hand, `#37;` is the `%` Mermaid shows. */
function unescapeMermaidText(text: string): string {
  return text.replace(WRITTEN, (code, nested: string | undefined) =>
    code === PERCENT ? '%' : nested ? `#${nested}37#59;` : PERCENT,
  )
}

function escapeC4Element(e: C4Element): C4Element {
  return {
    ...e,
    id: escapeMermaidText(e.id),
    label: escapeC4ElementText(e.label),
    ...(e.boundary === undefined ? {} : { boundary: escapeMermaidText(e.boundary) }),
    ...(e.description === undefined ? {} : { description: escapeC4ElementText(e.description) }),
    ...(e.technology === undefined ? {} : { technology: escapeC4ElementText(e.technology) }),
  }
}

/** Mermaid draws a flowchart id that holds `%%`, but would run the directive of one with `%%{`. */
function escapeFlowId(id: string): string {
  return id.includes('%%{') ? escapeMermaidText(id) : id
}

/** The diagram that is written as a flowchart, use cases and the like included. */
function escapeFlowchart(d: ActivityDiagram): ActivityDiagram {
  const label = (item: { label?: string }) =>
    item.label === undefined ? {} : { label: escapeMermaidText(item.label) }
  return {
    ...d,
    elements: d.elements.map((e) => ({
      ...e,
      id: escapeFlowId(e.id),
      ...(e.parent === undefined ? {} : { parent: escapeFlowId(e.parent) }),
      ...label(e),
    })),
    relations: d.relations.map((r) => ({
      ...r,
      from: escapeFlowId(r.from),
      to: escapeFlowId(r.to),
      ...label(r),
    })),
  }
}

/** The diagram with every text escaped for the writers, ids included; its layout keeps the ids. */
function escapeMermaidDiagram(diagram: MermaidSpec): MermaidSpec {
  if (diagram.kind === 'activity') return escapeFlowchart(diagram)
  const escaped = mapDiagram(diagram, escapeMermaidText)
  // A C4 title is a line of the diagram; the others go in the front matter.
  if (escaped.kind === 'c4' && diagram.kind === 'c4')
    return { ...escaped, elements: diagram.elements.map(escapeC4Element) }
  return diagram.title === undefined ? escaped : { ...escaped, title: diagram.title }
}

/** The diagram the reader made, with what the writer escaped turned back. */
function unescapeMermaidDiagram<D extends UmlSpec>(diagram: D): D {
  return mapDiagram(diagram, unescapeMermaidText)
}

export { escapeMermaidDiagram, escapeMermaidText, unescapeMermaidDiagram, unescapeMermaidText }
