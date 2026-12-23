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
import { mapDiagram } from './uml-text.ts'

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
