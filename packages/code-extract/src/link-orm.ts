import { type CodeNode, cleanName, columnKey, tableKey } from '@coreloom-uml/codemap'
import { isColumnType } from './column-type.ts'
import type { EntityColumnFact, PrismaModel, Span, SymbolRef } from './facts.ts'
import {
  type Context,
  codeKey,
  declarationOf,
  isSqlName,
  late,
  type ReadFile,
  resolveRef,
  spanHash,
  withHash,
} from './link-context.ts'
import { child, children, is, unwrap } from './syntax.ts'
import { typeormTableName } from './typeorm/entities.ts'

/**
 * Tables that are not written by migrations: TypeORM entities (the entity class `references` its
 * table and the entities it relates to, as a Lucid model does) and Prisma models (a table per
 * model, and a `references` edge from a table to the one it relates to). A table already in the
 * map (another entity of the same name, a migration) keeps its node; its columns are added.
 */

type TableSource = { path: string; span: Span }

/** The table's node, added with its declaration's hash when the map has none yet. */
function addTable(context: Context, name: string, scope: string, source: TableSource): string {
  const key = tableKey(name, scope)
  if (!context.builder.get(key)) {
    context.builder.add(
      withHash(
        { key, name, kind: 'table', path: source.path, line: source.span.line },
        spanHash(context, source.path, source.span),
      ),
    )
    context.counts.tables += 1
  }
  return key
}

function addColumn(
  context: Context,
  table: { name: string; key: string; scope: string },
  column: { name: string; type?: string; nullable?: boolean },
  source: TableSource,
) {
  if (!isSqlName(column.name)) return
  const key = columnKey(table.name, column.name, table.scope)
  if (!context.builder.get(key)) {
    const details: CodeNode['column'] = {}
    if (column.type !== undefined) details.type = cleanName(column.type)
    if (column.nullable !== undefined) details.nullable = column.nullable
    context.builder.add(
      withHash(
        {
          key,
          name: column.name,
          kind: 'column',
          path: source.path,
          line: source.span.line,
          column: details,
        },
        spanHash(context, source.path, source.span),
      ),
    )
    context.counts.columns += 1
  }
  context.builder.edge(table.key, key, 'contains', 'extracted')
}

/** How many values the enum a reference names holds (a TypeScript enum, an object, an array). */
function enumValues(context: Context, from: string, ref: SymbolRef): number | undefined {
  const target = resolveRef(context, from, ref)
  const declaration = target && declarationOf(context, target.file, target.name)
  if (!declaration) return undefined
  const node = declaration.node
  if (is(node, 'TSEnumDeclaration')) return children(node, 'members').length
  const init = unwrap(child(node, 'init'))
  if (is(init, 'ObjectExpression')) return children(init, 'properties').length
  if (is(init, 'ArrayExpression')) return children(init, 'elements').length
  return undefined
}

function entityColumnType(context: Context, file: string, column: EntityColumnFact) {
  if (column.type !== 'enum' || !column.enumRef) return column.type
  const count = enumValues(context, file, column.enumRef)
  return count === undefined ? 'enum' : `enum(${count})`
}

export function linkEntities(context: Context, file: ReadFile) {
  const scope = context.layout.packageOf(file.path)
  for (const entity of file.facts?.entities ?? []) {
    const entityKey = codeKey(context, file.path, entity.className)
    if (!entityKey) continue
    context.counts.models += 1
    const name = entity.table ?? typeormTableName(entity.className)
    if (name === undefined || !isSqlName(name)) continue
    const key = addTable(context, name, scope, { path: file.path, span: entity })
    context.builder.edge(entityKey, key, 'references', 'extracted')
    context.tables.typeorm.set(`${file.path}\u0000${entity.className}`, key)
    for (const column of entity.columns) {
      const type = entityColumnType(context, file.path, column)
      addColumn(
        context,
        { name, key, scope },
        { ...column, ...(type === undefined ? {} : { type }) },
        { path: file.path, span: column },
      )
    }
    for (const relation of entity.relations) {
      const target = resolveRef(context, file.path, relation)
      const related = target && codeKey(context, target.file, target.name)
      if (!related) continue
      context.builder.edge(entityKey, related, 'references', 'extracted')
      context.counts.relations += 1
    }
  }
}

/** A Prisma column's type: its native type, else its Prisma type (`enum(n)` for an enum). */
function prismaType(
  field: PrismaModel['fields'][number],
  enums: ReadonlyMap<string, number>,
): string | undefined {
  const count = enums.get(field.type)
  const written = count !== undefined ? `enum(${count})` : (field.nativeType ?? field.type)
  const type = field.list ? `${written}[]` : written
  return isColumnType(type) ? type : undefined
}

type ScopedModel = PrismaModel & { path: string }

/** Every package's Prisma models (from all its `.prisma` files), each model once. */
export function linkPrisma(context: Context, files: readonly ReadFile[]) {
  const byScope = new Map<
    string,
    { models: Map<string, ScopedModel>; enums: Map<string, number> }
  >()
  for (const file of files) {
    const prisma = file.facts?.prisma
    if (!prisma) continue
    const scope = context.layout.packageOf(file.path)
    const schema = byScope.get(scope) ?? { models: new Map(), enums: new Map() }
    byScope.set(scope, schema)
    for (const model of prisma.models) {
      if (!schema.models.has(model.name))
        schema.models.set(model.name, { ...model, path: file.path })
    }
    for (const item of prisma.enums)
      if (!schema.enums.has(item.name)) schema.enums.set(item.name, item.values)
  }
  let step = 0
  for (const [scope, { models, enums }] of byScope) {
    const keys = new Map<string, string>()
    const accessors = new Map<string, string>()
    context.tables.prisma.set(scope, accessors)
    // Per model, the models its list fields without a key point at: an implicit many-to-many is
    // a list on each side, found in constant time instead of a scan of the other model's fields.
    const backLists = new Map<string, Set<string>>()
    for (const model of models.values()) {
      step += 1
      if (late(context, step)) return
      if (!isSqlName(model.table)) continue
      const key = addTable(context, model.table, scope, { path: model.path, span: model })
      keys.set(model.name, key)
      // The client's accessor: the model's name, its first letter in lower case (`prisma.user`).
      const accessor = `${model.name.charAt(0).toLowerCase()}${model.name.slice(1)}`
      accessors.set(accessor, key)
      const anywhere = context.tables.prismaAnywhere.get(accessor) ?? new Set()
      anywhere.add(key)
      context.tables.prismaAnywhere.set(accessor, anywhere)
      const lists = new Set<string>()
      for (const field of model.fields) if (field.list && !field.holdsKey) lists.add(field.type)
      backLists.set(model.name, lists)
    }
    for (const model of models.values()) {
      const key = keys.get(model.name)
      if (key === undefined) continue
      for (const field of model.fields) {
        step += 1
        if (late(context, step)) return
        const related = models.get(field.type)
        if (!related) {
          const type = prismaType(field, enums)
          addColumn(
            context,
            { name: model.table, key, scope },
            {
              name: field.column,
              nullable: field.optional,
              ...(type === undefined ? {} : { type }),
            },
            { path: model.path, span: field },
          )
          continue
        }
        // The side that holds the key, or each side of an implicit many-to-many (two lists).
        const implicit = field.list && backLists.get(related.name)?.has(model.name) === true
        const target = keys.get(related.name)
        if (target === undefined || !(field.holdsKey || implicit)) continue
        context.builder.edge(key, target, 'references', 'extracted')
        context.counts.relations += 1
      }
    }
  }
}
