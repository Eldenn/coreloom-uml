import { isColumnType } from '../column-type.ts'
import { type DecoratorCall, decoratorsFrom, objectProperty, symbolRef } from '../decorators.ts'
import type { EntityColumnFact, EntityFact, SymbolRef } from '../facts.ts'
import { EXTRACT_LIMITS, type ExtractLimits } from '../limits.ts'
import type { FileSymbols } from '../symbols.ts'
import {
  child,
  children,
  is,
  lineOf,
  propertyName,
  type SyntaxNode,
  stringValue,
  unwrap,
} from '../syntax.ts'

/**
 * TypeORM entities: a class decorated with `@Entity()` (its table written as `@Entity('name')`
 * or `@Entity({ name })`, else TypeORM's default name, `typeormTableName`), its columns
 * (`@Column`, `@PrimaryColumn`, `@PrimaryGeneratedColumn`, the date and version columns), each
 * named as written (`{ name }`) or by its property, with the type it declares and whether it
 * may be null when it says so, and its relations (`@ManyToOne(() => User)`, `@OneToMany`,
 * `@OneToOne`, `@ManyToMany`). A `@ManyToOne`, and a `@OneToOne` with `@JoinColumn`, hold a
 * column: `@JoinColumn({ name })`, else TypeORM's `<property>Id`. Options are read only when
 * written as literals.
 */

const TYPEORM = ['typeorm'] as const

const RELATIONS = new Set(['ManyToOne', 'OneToMany', 'OneToOne', 'ManyToMany'])

/** Column decorators, with the type each one implies when none is written. */
const COLUMNS: Record<string, { type?: string; nullable?: boolean }> = {
  Column: {},
  PrimaryColumn: { nullable: false },
  PrimaryGeneratedColumn: { type: 'integer', nullable: false },
  CreateDateColumn: { type: 'timestamp' },
  UpdateDateColumn: { type: 'timestamp' },
  DeleteDateColumn: { type: 'timestamp' },
  VersionColumn: { type: 'integer' },
  ObjectIdColumn: { type: 'objectid' },
}

/**
 * TypeORM's default table name (`DefaultNamingStrategy.tableName`, `snakeCase`): `UserProfile`
 * → `user_profile`, no plural. Undefined for a name longer than `identifierLength`.
 */
export function typeormTableName(
  className: string,
  limits: ExtractLimits = EXTRACT_LIMITS,
): string | undefined {
  if (className.length > limits.identifierLength) return undefined
  return className
    .replace(/([A-Z])([A-Z])([a-z])/g, '$1_$2$3')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
}

/** The column's options: the object argument, wherever it is (`@Column('text', { ... })`). */
function optionsOf(call: DecoratorCall): SyntaxNode | undefined {
  return call.args.find((argument) => is(unwrap(argument), 'ObjectExpression'))
}

/** How many values an inline enum lists (`enum: ['a', 'b']`), else undefined. */
function inlineValues(node: SyntaxNode | undefined): number | undefined {
  const value = unwrap(node)
  return is(value, 'ArrayExpression') ? children(value, 'elements').length : undefined
}

function readColumn(
  call: DecoratorCall,
  property: string,
  member: SyntaxNode,
  symbols: FileSymbols,
) {
  const implied = COLUMNS[call.name] ?? {}
  const options = optionsOf(call)
  const optionType = stringValue(objectProperty(options, 'type'))
  const first = stringValue(call.args[0])
  // `@PrimaryGeneratedColumn('uuid')`: its first argument is a strategy, not a type.
  let type =
    call.name === 'PrimaryGeneratedColumn'
      ? (optionType ?? (first === 'uuid' ? 'uuid' : implied.type))
      : (optionType ?? first ?? implied.type)
  const enumValues = objectProperty(options, 'enum')
  let enumRef: SymbolRef | undefined
  if (type === 'enum' || type === 'simple-enum' || enumValues !== undefined) {
    const count = inlineValues(enumValues)
    if (count !== undefined) type = `enum(${count})`
    else {
      type = 'enum'
      enumRef = symbolRef(enumValues, symbols)
    }
  } else if (type !== undefined) {
    const length = unwrap(objectProperty(options, 'length'))
    const size = is(length, 'Literal') ? length.value : undefined
    if (typeof size === 'number' || typeof size === 'string') type = `${type}(${size})`
  }
  const nullableNode = unwrap(objectProperty(options, 'nullable'))
  const nullable =
    is(nullableNode, 'Literal') && typeof nullableNode.value === 'boolean'
      ? nullableNode.value
      : implied.nullable
  const column: EntityColumnFact = {
    name: stringValue(objectProperty(options, 'name')) ?? property,
    line: lineOf(member),
    start: member.start,
    end: member.end,
  }
  if (type !== undefined && (type === 'enum' || isColumnType(type))) column.type = type
  if (nullable !== undefined) column.nullable = nullable
  if (enumRef) column.enumRef = enumRef
  return column
}

/** The class a relation names: `() => User`, `(type) => User`. */
function relationTarget(argument: SyntaxNode | undefined, symbols: FileSymbols) {
  const fn = unwrap(argument)
  if (!is(fn, 'ArrowFunctionExpression', 'FunctionExpression')) return undefined
  return symbolRef(child(fn, 'body'), symbols)
}

/** The column `@JoinColumn({ name })` writes, or `undefined` when it names none. */
function joinColumnName(call: DecoratorCall | undefined): string | undefined {
  const argument = unwrap(call?.args[0])
  const first = is(argument, 'ArrayExpression') ? children(argument, 'elements')[0] : argument
  return stringValue(objectProperty(first, 'name'))
}

export function readEntities(
  symbols: FileSymbols,
  limits: ExtractLimits = EXTRACT_LIMITS,
): EntityFact[] {
  const entities: EntityFact[] = []
  for (const declaration of symbols.declarations) {
    if (declaration.kind !== 'class' || declaration.name.length > limits.identifierLength) continue
    const node = declaration.node
    if (!is(node, 'ClassDeclaration', 'ClassExpression')) continue
    const entity = decoratorsFrom(node, symbols, TYPEORM).find((call) => call.name === 'Entity')
    if (!entity) continue
    const table = stringValue(entity.args[0]) ?? stringValue(objectProperty(entity.args[0], 'name'))
    const columns: EntityColumnFact[] = []
    const relations: SymbolRef[] = []
    for (const member of children(child(node, 'body'), 'body')) {
      if (!is(member, 'PropertyDefinition')) continue
      const property = propertyName(child(member, 'key'), member.computed === true)
      if (property === undefined) continue
      const decorators = decoratorsFrom(member, symbols, TYPEORM)
      const columnCall = decorators.find((call) => COLUMNS[call.name] !== undefined)
      if (columnCall) columns.push(readColumn(columnCall, property, member, symbols))
      const relation = decorators.find((call) => RELATIONS.has(call.name))
      if (!relation) continue
      const target = relationTarget(relation.args[0], symbols)
      if (target) relations.push(target)
      const join = decorators.find((call) => call.name === 'JoinColumn')
      if (relation.name === 'ManyToOne' || (relation.name === 'OneToOne' && join)) {
        columns.push({
          name: joinColumnName(join) ?? `${property}Id`,
          line: lineOf(member),
          start: member.start,
          end: member.end,
        })
      }
    }
    entities.push({
      className: declaration.name,
      table,
      columns,
      relations,
      line: lineOf(node),
      start: node.start,
      end: node.end,
    })
  }
  return entities
}
