import { tableKey } from '@coreloom-uml/codemap'
import type { DataAccessFact } from './facts.ts'
import {
  type Context,
  declarationOf,
  isSqlName,
  type ReadFile,
  resolveRef,
} from './link-context.ts'

/**
 * Links the tables the code reads and writes (`data-access.ts`): an edge `reads` or `writes`
 * from the declaration the call is written in (the file at the top level) to the table the ORM
 * maps, found in `context.tables` once every model, entity and Prisma schema is linked. A Lucid
 * call must name a Lucid model and a TypeORM one an entity, of a file of the repository; a
 * Prisma accessor names a model of its package's schemas, else the one model of that accessor
 * in the repository (then `inferred`); a literal names a table its package's migrations create.
 * Anything else gives no edge: a table is never added from a call.
 */

function tableOf(
  context: Context,
  file: ReadFile,
  fact: DataAccessFact,
): { key: string; confidence: DataAccessFact['confidence'] } | undefined {
  const { target } = fact
  if (target.orm === 'sql') {
    if (!isSqlName(target.table)) return undefined
    const key = tableKey(target.table, context.layout.packageOf(file.path))
    return context.builder.get(key)?.kind === 'table'
      ? { key, confidence: fact.confidence }
      : undefined
  }
  if (target.orm === 'prisma') {
    const scoped = context.tables.prisma
      .get(context.layout.packageOf(file.path))
      ?.get(target.accessor)
    if (scoped !== undefined) return { key: scoped, confidence: fact.confidence }
    const anywhere = context.tables.prismaAnywhere.get(target.accessor)
    if (anywhere?.size !== 1) return undefined
    return { key: [...anywhere][0] as string, confidence: 'inferred' }
  }
  const resolved = resolveRef(context, file.path, target.model)
  if (!resolved) return undefined
  const key = context.tables[target.orm].get(`${resolved.file}\u0000${resolved.name}`)
  return key === undefined ? undefined : { key, confidence: fact.confidence }
}

export function linkDataAccess(context: Context, file: ReadFile, linked: Set<string>) {
  for (const fact of file.facts?.dataAccess ?? []) {
    const table = tableOf(context, file, fact)
    if (!table) continue
    const declaration =
      fact.from === undefined ? undefined : declarationOf(context, file.path, fact.from)
    const from = declaration
      ? context.builder.symbol(file.path, declaration)
      : context.builder.file(file.path)
    context.builder.edge(from, table.key, fact.access, table.confidence)
    const id = `${from}\u0000${table.key}\u0000${fact.access}`
    if (linked.has(id)) continue
    linked.add(id)
    context.counts[fact.access] += 1
  }
}
