import type { HttpMethod } from '@coreloom-uml/codemap'

/**
 * What the readers find in one file, before files are linked to each other: references to other
 * files are still import specifiers (`ImportRef`), resolved by `link.ts` once every file is read.
 * Every fact carries where it is written (`start`/`end`: offsets in the file's text) so its node
 * gets a line and a content hash.
 */

export type Span = { line: number; start: number; end: number }

/** A symbol another file exports: `imported` is `default` or the exported name. */
export type ImportRef = { specifier: string; imported: string }

/** A class or symbol of the same file, by name. */
export type LocalRef = { local: string }

export type SymbolRef = ImportRef | LocalRef

export type RouteFact = Span & {
  method: HttpMethod
  path: string
  /** The controller and its method; absent for an inline closure. */
  handler?: { controller: SymbolRef; method: string }
  /** Names of the router's named middleware the route goes through (`middleware.auth()`). */
  middleware: string[]
  /**
   * A NestJS route: its application's global prefix (`setGlobalPrefix`) goes before its path and
   * its application's global guards guard it.
   */
  nest?: boolean
  /** Guards the route goes through (NestJS `@UseGuards`, its class's then its method's). */
  guards?: SymbolRef[]
  /** Classes its handler takes as input (NestJS `@Body()`, `@Query()`, `@Param()`). */
  inputs?: SymbolRef[]
}

export type NamedMiddlewareFact = { name: string; target: ImportRef }

export type ColumnFact = Span & { name: string; type?: string; nullable?: boolean }

export type TableOperation =
  | (Span & { kind: 'create'; table: string; columns: ColumnFact[] })
  | (Span & {
      kind: 'alter'
      table: string
      columns: ColumnFact[]
      dropped: string[]
      renamed: [string, string][]
      nullable: [string, boolean][]
    })
  | { kind: 'drop'; table: string }
  | { kind: 'rename'; from: string; to: string }

export type RelationKind = 'hasOne' | 'hasMany' | 'belongsTo' | 'manyToMany' | 'hasManyThrough'

export type ModelFact = {
  className: string
  /** `static table = '...'`, else undefined (Lucid's default name is computed when linking). */
  table: string | undefined
  relations: { kind: RelationKind; target: SymbolRef }[]
}

export type Usage =
  | { kind: 'dispatch'; target: SymbolRef }
  | { kind: 'validate'; target: SymbolRef }
  | { kind: 'call'; external: string }
  /** A job added to a queue by its name (`this.queue.add()`, the queue from `@InjectQueue`). */
  | { kind: 'enqueue'; queue: string }

export type UsageFact = Usage & {
  /** The declaration of the file it is in (`Class.method`), undefined at the top level. */
  from: string | undefined
}

/**
 * What names the table a call reads or writes: a Lucid model or a TypeORM entity (by its class,
 * checked to be one when linking), a Prisma model (by its client's accessor, `prisma.user`), or
 * a table written as a literal (`db.from('users')`).
 */
export type TableTarget =
  | { orm: 'lucid' | 'typeorm'; model: SymbolRef }
  | { orm: 'prisma'; accessor: string }
  | { orm: 'sql'; table: string }

/**
 * A read or a write of a table by the code of a declaration (`data-access.ts`). `confidence` is
 * `extracted` when the receiver's type or the model class is written in the code, `inferred`
 * when the reader deduced it (a variable a model call returned, a transaction's client).
 */
export type DataAccessFact = {
  access: 'reads' | 'writes'
  target: TableTarget
  confidence: 'extracted' | 'inferred'
  /** The declaration of the file it is in (`Class.method`), undefined at the top level. */
  from: string | undefined
}

/** A TypeORM entity column; `enumRef` names the enum a `type: 'enum'` column takes its values from. */
export type EntityColumnFact = ColumnFact & { enumRef?: SymbolRef }

/** A TypeORM entity (`@Entity`): its table (written, else undefined), columns and relations. */
export type EntityFact = Span & {
  className: string
  table: string | undefined
  columns: EntityColumnFact[]
  relations: SymbolRef[]
}

/** A field of a Prisma model: a column, or a relation to another model (`type` names it). */
export type PrismaField = Span & {
  name: string
  /** The column's name (`@map`, else the field's). */
  column: string
  type: string
  list: boolean
  optional: boolean
  /** The native type (`@db.VarChar(255)` as `VarChar(255)`). */
  nativeType?: string
  /** Its `@relation` names the columns it holds (`fields: [...]`). */
  holdsKey: boolean
}

export type PrismaModel = Span & {
  name: string
  /** The table's name (`@@map`, else the model's). */
  table: string
  fields: PrismaField[]
}

/** What one `.prisma` file declares: its models, and its enums with how many values each has. */
export type PrismaFacts = { models: PrismaModel[]; enums: { name: string; values: number }[] }

/** NestJS facts of a file that are not routes. */
export type NestFacts = {
  /** `app.setGlobalPrefix('api')`, when its argument is a literal a route path can hold. */
  globalPrefix: string | undefined
  /** Guards on every route of the application (`APP_GUARD` providers, `useGlobalGuards`). */
  globalGuards: SymbolRef[]
  /** `@Module` classes: their folder is a domain. */
  modules: string[]
  /** Queue processors (`@Processor('name')` of `@nestjs/bull`, `@nestjs/bullmq`). */
  processors: { className: string; queue: string }[]
}

/** A class-validator DTO and the enum one of its `@IsEnum` checks against. */
export type EnumRefFact = { from: string; target: SymbolRef }

/** Everything one file holds for the readers. */
export type FileFacts = {
  routes: RouteFact[]
  /**
   * Routes the file declares that were left out: past `routesPerFile`, or a path longer than
   * `CODE_MAP_LIMITS.routePath`.
   */
  droppedRoutes: number
  namedMiddleware: NamedMiddlewareFact[]
  /** Set for a migration: what its `up()` does, in order. */
  migration: TableOperation[] | undefined
  models: ModelFact[]
  /** Names of the file's top-level validators (`vine.create`, class-validator DTOs). */
  validators: string[]
  /** The enums the file's DTOs check against (`@IsEnum`). */
  enumRefs: EnumRefFact[]
  usages: UsageFact[]
  /** The tables the file's code reads and writes through an ORM, each fact once. */
  dataAccess: DataAccessFact[]
  /** Set for a file of a NestJS package. */
  nest: NestFacts | undefined
  entities: EntityFact[]
  /** Set for a `.prisma` file of a package that declares Prisma. */
  prisma: PrismaFacts | undefined
}

export function emptyFacts(): FileFacts {
  return {
    routes: [],
    droppedRoutes: 0,
    namedMiddleware: [],
    migration: undefined,
    models: [],
    validators: [],
    enumRefs: [],
    usages: [],
    dataAccess: [],
    nest: undefined,
    entities: [],
    prisma: undefined,
  }
}
