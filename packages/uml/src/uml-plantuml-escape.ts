// Coreloom UML — the texts of a diagram as PlantUML's preprocessor must not read them. Titles,
// labels, notes, members and ids are typed by people, imported or written by a model, and whoever
// renders the written text runs PlantUML's preprocessor on it first. That preprocessor acts on:
//   - a line that starts with `!` (after blanks): a directive (`!include`, `!includeurl`,
//     `!define`, `!function`…) or, since PlantUML's Python preprocessor, a Python line;
//   - `%name(` anywhere on a line: a builtin function (`%getenv`, `%load_json`, `%file_exists`,
//     `%date`…);
//   - `!{expr}` anywhere on a line: a Python interpolation (`puml.getenv`, `puml.read`,
//     `puml.file_exists`…).
// Checked against PlantUML's sources and pages: `TLineType` (which lines are directives),
// `CodeIteratorShortComment` (a `'` comment line is skipped before anything else, so the layout
// line may hold raw ids), `TContext.interpolatePython`, `PYTHON_PREPROCESSOR.md` §2-3 and
// `PYTHON_STDFUNCTIONS.md` on master (after v1.2026.10), and https://plantuml.com/preprocessing and
// https://plantuml.com/security. So the writer encodes EVERY `%` and EVERY `!`, wherever they are,
// and `&#` as numeric character references, which PlantUML shows as the same characters; the
// reader turns them back. Line ends are normalised to `\n` first: PlantUML starts a line at a lone
// `\r` too, and the writers only flatten `\n`.
import type { UmlSpec } from './uml.ts'

/** What the writer encodes, and how; `&#` first, so the others are never encoded twice. */
const AMPERSAND = '&#38;'
const PERCENT = '&#37;'
const BANG = '&#33;'

/** The three references the writer makes, read in one pass so `&#38;#37;` stays `&#37;`. */
const REFERENCE = /&#(3[378]);/g

/**
 * A text the preprocessor reads as it is: `\r` and `\r\n` become `\n`, then `&#`, every `%` and
 * every `!` are encoded. Reading it back gives the text with its line ends as `\n`.
 */
function escapePlantText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replaceAll('&#', `${AMPERSAND}#`)
    .replaceAll('%', PERCENT)
    .replaceAll('!', BANG)
}

/** The text a PlantUML reference stood for: `&#37;` → `%`, `&#33;` → `!`, `&#38;` → `&`. */
function unescapePlantText(text: string): string {
  return text.replace(REFERENCE, (_all, code: string) => String.fromCharCode(Number(code)))
}

/**
 * Every string value through `change`. Object keys are never changed: the only record keyed by id
 * in the model is the diagram's top-level `layout`, which is left out whole, since the layout line
 * is a comment that keeps the original ids (a test keeps it the only one).
 */
function mapTexts(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value)
  if (Array.isArray(value)) return value.map((item) => mapTexts(item, change))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, mapTexts(item, change)]),
  )
}

/** The diagram with `change` applied to every string but those of its top-level `layout`. */
function mapDiagram<D extends UmlSpec>(diagram: D, change: (text: string) => string): D {
  const mapped = mapTexts(diagram, change) as D
  // Put the original layout back over the mapped copy.
  return 'layout' in diagram && diagram.layout !== undefined
    ? { ...mapped, layout: diagram.layout }
    : mapped
}

/**
 * The diagram with every text escaped, for the writers: ids, titles, labels, notes, members…
 * Fixed words (kinds, arrows, keys) hold nothing to escape and come through unchanged.
 */
function escapeDiagram<D extends UmlSpec>(diagram: D): D {
  return mapDiagram(diagram, escapePlantText)
}

/** The diagram the reader made, with what the writer escaped turned back. */
function unescapeDiagram<D extends UmlSpec>(diagram: D): D {
  return mapDiagram(diagram, unescapePlantText)
}

export { escapeDiagram, escapePlantText, unescapeDiagram, unescapePlantText }
