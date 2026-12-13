import type { ColumnFact, TableOperation } from '../facts.ts'
import {
  child,
  children,
  identifierName,
  is,
  lineOf,
  memberPath,
  propertyName,
  type SyntaxNode,
  stringValue,
  unwrap,
  type WalkBounds,
  walk,
} from '../syntax.ts'

/**
 * Lucid migrations (`database/migrations/*.ts`, a default-exported class extending
 * `BaseSchema`): what their `up()` does to tables, through `this.schema` and knex's table
 * builder. `down()` is never read (it undoes `up()`), nor raw SQL (`this.schema.raw`).
 */

/** Whether a file is a migration, by where it lives. */
export function isMigrationPath(path: string): boolean {
  return /(?:^|\/)database\/migrations\/[^/]+\.[cm]?[jt]s$/.test(path)
}

/** knex's column builders; any other call on the table builder is not a column. */
const COLUMN_TYPES = new Set([
  'increments',
  'bigIncrements',
  'integer',
  'bigInteger',
  'bigint',
  'tinyint',
  'smallint',
  'mediumint',
  'text',
  'string',
  'float',
  'double',
  'decimal',
  'boolean',
  'date',
  'datetime',
  'dateTime',
  'time',
  'timestamp',
  'timestamptz',
  'binary',
  'enum',
  'enu',
  'json',
  'jsonb',
  'uuid',
  'specificType',
  'geometry',
  'geography',
  'point',
])

/** The column builders whose literal arguments say something of the type (`string(254)`). */
const TYPED_ARGUMENTS = new Set([
  'string',
  'decimal',
  'float',
  'double',
  'enum',
  'enu',
  'specificType',
])

/** Longest builder chain read (`table.string('a').notNullable().unique()...`). */
const MAX_CHAIN = 32

type Step = { name: string; args: SyntaxNode[] }

/** `table.string('a').notNullable()` as `[string('a'), notNullable()]`, when based on `table`. */
function builderSteps(expression: SyntaxNode | undefined, table: string): Step[] | undefined {
  const steps: Step[] = []
  let current = unwrap(expression)
  while (is(current, 'CallExpression')) {
    if (steps.length >= MAX_CHAIN) return undefined
    const callee = unwrap(child(current, 'callee'))
    if (!is(callee, 'MemberExpression')) return undefined
    const name = propertyName(child(callee, 'property'), callee.computed === true)
    if (name === undefined) return undefined
    steps.unshift({ name, args: children(current, 'arguments') })
    current = unwrap(child(callee, 'object'))
  }
  return identifierName(current) === table && steps.length > 0 ? steps : undefined
}

function literalText(node: SyntaxNode | undefined): string | undefined {
  const value = unwrap(node)
  if (
    is(value, 'Literal') &&
    (typeof value.value === 'number' || typeof value.value === 'string')
  ) {
    return String(value.value)
  }
  if (is(value, 'ArrayExpression')) {
    const items = children(value, 'elements').map(literalText)
    return items.every((item) => item !== undefined) ? items.join(', ') : undefined
  }
  return undefined
}

/** Characters of a column type kept in a map; a longer one is the builder's name. */
const COLUMN_TYPE_LENGTH = 64

/**
 * A column type as SQL writes it: words, with an optional list of numbers or words in brackets
 * and array marks (`varchar(255)`, `double precision`, `vector(1536)`, `text[]`). Anything else
 * a migration writes there (a quote, a comment, a whole statement) is replaced by the builder's
 * name (`specificType`).
 */
const COLUMN_TYPE = /^[A-Za-z][A-Za-z0-9_ ]*(\([A-Za-z0-9_, ]*\))?(\[\])*$/

function columnType(step: Step): string {
  if (!TYPED_ARGUMENTS.has(step.name)) return step.name
  const written = writtenType(step)
  return written.length <= COLUMN_TYPE_LENGTH && COLUMN_TYPE.test(written) ? written : step.name
}

/** The type a builder call writes: its own name, with its literal arguments or value count. */
function writtenType(step: Step): string {
  if (step.name === 'specificType') return literalText(step.args[1]) ?? step.name
  // Its values are business words, of any number: only how many.
  if (step.name === 'enum' || step.name === 'enu') {
    const values = unwrap(step.args[1])
    return is(values, 'ArrayExpression')
      ? `${step.name}(${children(values, 'elements').length})`
      : step.name
  }
  const details = step.args.slice(1).map(literalText)
  const known = details.filter((item): item is string => item !== undefined)
  return known.length > 0 ? `${step.name}(${known.join(', ')})` : step.name
}

function nullability(steps: readonly Step[], type: string): boolean | undefined {
  let nullable: boolean | undefined =
    type === 'increments' || type === 'bigIncrements' ? false : undefined
  for (const step of steps.slice(1)) {
    if (step.name === 'notNullable' || step.name === 'primary') nullable = false
    else if (step.name === 'nullable') nullable = true
  }
  return nullable
}

type TableChanges = {
  columns: ColumnFact[]
  dropped: string[]
  renamed: [string, string][]
  nullable: [string, boolean][]
}

/** What a `createTable` or `alterTable` callback does to its table. */
function readTableCallback(callback: SyntaxNode | undefined, bounds: WalkBounds): TableChanges {
  const changes: TableChanges = { columns: [], dropped: [], renamed: [], nullable: [] }
  const fn = unwrap(callback)
  if (!is(fn, 'ArrowFunctionExpression', 'FunctionExpression')) return changes
  const table = identifierName(children(fn, 'params')[0])
  const body = child(fn, 'body')
  if (table === undefined || body === undefined) return changes
  walk(body, bounds, (node) => {
    if (!is(node, 'ExpressionStatement')) return undefined
    const steps = builderSteps(child(node, 'expression'), table)
    const [base] = steps ?? []
    if (!steps || !base) return false
    const names = base.args.map((arg) => stringValue(arg))
    const first = names[0]
    if (COLUMN_TYPES.has(base.name) && first !== undefined) {
      const type = columnType(base)
      const column: ColumnFact = {
        name: first,
        type,
        line: lineOf(node),
        start: node.start,
        end: node.end,
      }
      const nullable = nullability(steps, base.name)
      if (nullable !== undefined) column.nullable = nullable
      changes.columns.push(column)
    } else if (base.name === 'timestamps') {
      for (const name of ['created_at', 'updated_at']) {
        changes.columns.push({
          name,
          type: 'timestamp',
          line: lineOf(node),
          start: node.start,
          end: node.end,
        })
      }
    } else if (base.name === 'dropColumn' || base.name === 'dropColumns') {
      changes.dropped.push(...names.filter((name): name is string => name !== undefined))
    } else if (base.name === 'dropTimestamps') {
      changes.dropped.push('created_at', 'updated_at')
    } else if (base.name === 'renameColumn' && first !== undefined && names[1] !== undefined) {
      changes.renamed.push([first, names[1]])
    } else if (
      (base.name === 'setNullable' || base.name === 'dropNullable') &&
      first !== undefined
    ) {
      changes.nullable.push([first, base.name === 'setNullable'])
    }
    return false
  })
  return changes
}

/** `'users'`, or `this.tableName` read from the class's own `tableName` property. */
function tableNameOf(node: SyntaxNode | undefined, properties: ReadonlyMap<string, string>) {
  const literal = stringValue(node)
  if (literal !== undefined) return literal
  const path = memberPath(node)
  return path?.length === 2 && path[0] === 'this' && path[1] ? properties.get(path[1]) : undefined
}

/** The default-exported class of a migration, its string properties and its `up()` body. */
function migrationClass(program: SyntaxNode) {
  for (const statement of children(program, 'body')) {
    if (!is(statement, 'ExportDefaultDeclaration')) continue
    const declaration = child(statement, 'declaration')
    if (!is(declaration, 'ClassDeclaration', 'ClassExpression')) return undefined
    const properties = new Map<string, string>()
    let up: SyntaxNode | undefined
    for (const member of children(child(declaration, 'body'), 'body')) {
      const name = propertyName(child(member, 'key'), member.computed === true)
      if (name === undefined) continue
      if (is(member, 'PropertyDefinition')) {
        const value = stringValue(child(member, 'value'))
        if (value !== undefined) properties.set(name, value)
      } else if (is(member, 'MethodDefinition') && name === 'up') {
        up = child(child(member, 'value'), 'body')
      }
    }
    return { properties, up }
  }
  return undefined
}

const CREATE = new Set(['createTable', 'createTableIfNotExists'])
const ALTER = new Set(['alterTable', 'table'])
const DROP = new Set(['dropTable', 'dropTableIfExists'])

export function readMigration(
  program: SyntaxNode,
  bounds: WalkBounds,
): TableOperation[] | undefined {
  const found = migrationClass(program)
  if (!found?.up) return found ? [] : undefined
  const { properties, up } = found
  const operations: TableOperation[] = []
  walk(up, bounds, (node) => {
    if (!is(node, 'CallExpression')) return undefined
    const callee = unwrap(child(node, 'callee'))
    if (!is(callee, 'MemberExpression')) return undefined
    const method = propertyName(child(callee, 'property'), callee.computed === true)
    // `this.schema.createTable(...)`, or `this.schema.withSchema('x').createTable(...)`.
    const owner = memberPath(child(callee, 'object'))
    const ownerNode = unwrap(child(callee, 'object'))
    const withSchema = is(ownerNode, 'CallExpression')
      ? memberPath(child(ownerNode, 'callee'))
      : undefined
    const onSchema =
      (owner?.length === 2 && owner[0] === 'this' && owner[1] === 'schema') ||
      withSchema?.join('.') === 'this.schema.withSchema'
    if (method === undefined || !onSchema) return undefined
    const args = children(node, 'arguments')
    const table = tableNameOf(args[0], properties)
    if (table === undefined) return undefined
    const span = { line: lineOf(node), start: node.start, end: node.end }
    if (CREATE.has(method)) {
      operations.push({
        kind: 'create',
        table,
        ...span,
        columns: readTableCallback(args[1], bounds).columns,
      })
      return false
    }
    if (ALTER.has(method)) {
      operations.push({ kind: 'alter', table, ...span, ...readTableCallback(args[1], bounds) })
      return false
    }
    if (DROP.has(method)) {
      operations.push({ kind: 'drop', table })
      return false
    }
    if (method === 'renameTable') {
      const to = tableNameOf(args[1], properties)
      if (to !== undefined) operations.push({ kind: 'rename', from: table, to })
      return false
    }
    return undefined
  })
  return operations
}
