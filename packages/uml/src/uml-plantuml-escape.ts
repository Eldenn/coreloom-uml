// Coreloom UML — the texts of a diagram as PlantUML's preprocessor must not read them. Before
// drawing, PlantUML evaluates `%name(…)` anywhere on a line (`%getenv`, `%load_json`, `%date`…) and
// runs a line that starts with `!` as a directive (`!include`, `!includeurl`, `!define`…). Titles,
// labels, notes, members and ids are typed by people, imported or written by a model, so the
// writer encodes `%`, a `!` that starts a line and `&#` as numeric character references, which
// PlantUML shows as the same characters, and the reader turns them back.
import type { UmlSpec } from './uml.ts'

/** What the writer encodes, and how; `&` first, so the others are never encoded twice. */
const AMPERSAND = '&#38;'
const PERCENT = '&#37;'
const BANG = '&#33;'

/** A `!` at the start of a line, after what PlantUML trims: blanks and control characters. */
const LEADING_BANG = /(^|\n)([\s\p{Cc}]*)!/gu
/** The three references the writer makes, read in one pass so `&#38;#37;` stays `&#37;`. */
const REFERENCE = /&#(3[378]);/g

/**
 * A text the preprocessor reads as it is: `\r` and `\r\n` become `\n` (PlantUML starts a line at
 * each, and the writers flatten `\n`), then `&#`, `%` and a `!` that starts a line are encoded.
 */
function escapePlantText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replaceAll('&#', `${AMPERSAND}#`)
    .replaceAll('%', PERCENT)
    .replace(LEADING_BANG, `$1$2${BANG}`)
}

/** The text a PlantUML reference stood for: `&#37;` → `%`, `&#33;` → `!`, `&#38;` → `&`. */
function unescapePlantText(text: string): string {
  return text.replace(REFERENCE, (_all, code: string) => String.fromCharCode(Number(code)))
}

/** Every string of a value through `change`, but the layout (positions keyed by id). */
function mapTexts(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value)
  if (Array.isArray(value)) return value.map((item) => mapTexts(item, change))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === 'layout' ? item : mapTexts(item, change),
    ]),
  )
}

/**
 * The diagram with every text escaped, for the writers: ids, titles, labels, notes, members…
 * Fixed words (kinds, arrows, keys) hold nothing to escape and come through unchanged.
 */
function escapeDiagram<D extends UmlSpec>(diagram: D): D {
  return mapTexts(diagram, escapePlantText) as D
}

/** The diagram the reader made, with what the writer escaped turned back. */
function unescapeDiagram<D extends UmlSpec>(diagram: D): D {
  return mapTexts(diagram, unescapePlantText) as D
}

export { escapeDiagram, escapePlantText, unescapeDiagram, unescapePlantText }
