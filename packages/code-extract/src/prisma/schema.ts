import type { PrismaFacts, PrismaField, PrismaModel } from '../facts.ts'
import { EXTRACT_LIMITS, type ExtractLimits } from '../limits.ts'

/**
 * Prisma schemas (`schema.prisma`, or the files of a `prisma/schema/` folder), read line by line
 * by a small grammar of our own, never by Prisma: `model X { ... }` blocks (the table, `@@map`
 * else the model's name), their fields (`name Type[]? @map("col") @db.VarChar(255)
 * @relation(fields: [...], ...)`) and the `enum X { ... }` blocks (how many values each holds:
 * their names are business words, not kept). A field whose type is another model is a
 * relation, the others are columns. Every line is read once by patterns that cannot rescan it,
 * a line longer than `PRISMA_LINE_LENGTH` is skipped, and the reading stops at the deadline.
 */

/** Characters of one schema line read; a longer line (no real schema has one) is skipped. */
export const PRISMA_LINE_LENGTH = 2000

/** Whether the file is a Prisma schema: `schema.prisma`, or any `.prisma` file of a folder. */
export function isPrismaSchema(path: string): boolean {
  return path.endsWith('.prisma')
}

/** Lines read between two looks at the clock. */
const LINES_PER_CLOCK_CHECK = 1024

const IDENTIFIER = '[A-Za-z][A-Za-z0-9_]*'
const BLOCK = new RegExp(`^(model|enum|view|type|datasource|generator)\\s+(${IDENTIFIER})\\s*\\{$`)
// After the type, one run of spaces then a character that is not one: a single way to split the
// line, so a line of spaces never makes the pattern try each split (`.` would also stop at `\r`).
const FIELD = new RegExp(
  `^(${IDENTIFIER})\\s+(${IDENTIFIER}|Unsupported\\("[^"]*"\\))(\\[\\])?(\\?)?(?:\\s+(\\S[^]*))?$`,
)
const ENUM_VALUE = new RegExp(`^${IDENTIFIER}(?:\\s+@.*)?$`)
const MAP = /^@@?map\(\s*(?:name\s*:\s*)?"([^"]*)"\s*\)/
const NATIVE = /^@db\.([A-Za-z][A-Za-z0-9]*)(\([A-Za-z0-9_, ]*\))?/
const FIELDS = /\bfields\s*:/

/** The line without its `//` comment (outside a string), trimmed. */
function withoutComment(line: string): string {
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === '\\' && quoted) index += 1
    else if (char === '"') quoted = !quoted
    else if (!quoted && char === '/' && line[index + 1] === '/') return line.slice(0, index).trim()
  }
  return line.trim()
}

/** The text of every `@name(...)` of a field's attributes, each from its `@`. */
function attributesOf(text: string): string[] {
  const found: string[] = []
  let index = text.indexOf('@')
  while (index !== -1) {
    const next = text.indexOf('@', index + 1)
    found.push(text.slice(index, next === -1 ? text.length : next).trim())
    index = next
  }
  return found
}

function readField(line: string, at: { line: number; start: number; end: number }) {
  const match = FIELD.exec(line)
  if (!match) return undefined
  const [, name, type, list, optional, rest] = match as unknown as [
    string,
    string,
    string,
    string | undefined,
    string | undefined,
    string | undefined,
  ]
  const field: PrismaField = {
    name,
    column: name,
    type: type.startsWith('Unsupported') ? 'Unsupported' : type,
    list: list !== undefined,
    optional: optional !== undefined,
    holdsKey: false,
    ...at,
  }
  for (const attribute of attributesOf(rest ?? '')) {
    const mapped = attribute.startsWith('@map') ? MAP.exec(attribute)?.[1] : undefined
    if (mapped) field.column = mapped
    const native = NATIVE.exec(attribute)
    if (native) field.nativeType = `${native[1]}${native[2] ?? ''}`
    if (attribute.startsWith('@relation(') && FIELDS.test(attribute)) field.holdsKey = true
  }
  return field
}

export function readPrismaSchema(
  text: string,
  limits: ExtractLimits = EXTRACT_LIMITS,
  deadline: number = Number.POSITIVE_INFINITY,
): PrismaFacts | 'time' {
  const models: PrismaModel[] = []
  const enums: PrismaFacts['enums'] = []
  let block: { kind: string; name: string; start: number; startLine: number } | undefined
  let fields: PrismaField[] = []
  let table: string | undefined
  let values = 0
  let offset = 0
  let lineNumber = 0
  while (offset <= text.length) {
    lineNumber += 1
    if (lineNumber % LINES_PER_CLOCK_CHECK === 0 && Date.now() > deadline) return 'time'
    const newline = text.indexOf('\n', offset)
    const end = newline === -1 ? text.length : newline
    const start = offset
    offset = end + 1
    if (end - start > PRISMA_LINE_LENGTH) continue
    const line = withoutComment(text.slice(start, end))
    if (line === '') continue
    if (block === undefined) {
      const opened = BLOCK.exec(line)
      if (opened) {
        block = {
          kind: opened[1] as string,
          name: opened[2] as string,
          start,
          startLine: lineNumber,
        }
        fields = []
        table = undefined
        values = 0
      }
      continue
    }
    if (line === '}') {
      if (block.kind === 'model' && block.name.length <= limits.identifierLength) {
        models.push({
          name: block.name,
          table: table ?? block.name,
          fields,
          line: block.startLine,
          start: block.start,
          end,
        })
      } else if (block.kind === 'enum') enums.push({ name: block.name, values })
      block = undefined
      continue
    }
    if (block.kind === 'enum') {
      if (ENUM_VALUE.test(line)) values += 1
    } else if (block.kind === 'model') {
      if (line.startsWith('@@')) {
        const mapped = MAP.exec(line)?.[1]
        if (mapped) table = mapped
        continue
      }
      const field = readField(line, { line: lineNumber, start, end })
      if (field && field.name.length <= limits.identifierLength) fields.push(field)
    }
  }
  return { models, enums }
}
