import { decoratorsFrom, fromPackage, symbolRef } from './decorators.ts'
import type { DataAccessFact, SymbolRef, TableTarget } from './facts.ts'
import type { Framework } from './frameworks.ts'
import { EXTRACT_LIMITS, type ExtractLimits } from './limits.ts'
import type { Declaration, FileSymbols } from './symbols.ts'
import {
  child,
  children,
  identifierName,
  is,
  propertyName,
  type SyntaxNode,
  stringValue,
  unwrap,
  type WalkBounds,
  walk,
} from './syntax.ts'

/**
 * The tables a file's code reads and writes through an ORM, call by call, each attributed to
 * the declaration it is written in (the node `calls` starts from):
 *
 * - Lucid (AdonisJS packages only): `Model.query()...` (a write when an `update`, `delete`,
 *   `increment` or `decrement` is chained after it), `Model.find*`, `Model.all`, `Model.first*`
 *   read; `Model.create*`, `Model.updateOrCreate*`, `Model.firstOrCreate`, `Model.truncate`
 *   write; `instance.save()`, `instance.delete()` (also after `.merge()` or `.fill()`) write
 *   when the instance is a parameter typed with a class, a `new Model()` or what a model call
 *   returned; `db.from('<literal>')` reads and `db.table('<literal>')` writes, a write either way
 *   when an `insert`, `update`, `delete`... is chained after it, on Lucid's `db` service, a query
 *   client typed as one or the client a `db.transaction` callback gets.
 * - TypeORM (any package: recognised by its imports): a repository injected with
 *   `@InjectRepository(Entity)` or typed `Repository<Entity>`, `dataSource.getRepository(Entity)`
 *   and a variable it is put in: `find*`, `count*`, `exist*`... read; `save`, `insert`, `update`,
 *   `delete`, `remove`, `softDelete`... write; `createQueryBuilder()` reads, or writes with an
 *   `insert`, `update` or `delete` chained after it.
 * - Prisma (packages that declare Prisma only): `<client>.<model>.findMany|findUnique|findFirst|
 *   count|aggregate|groupBy` read, `create|createMany|update|updateMany|upsert|delete|deleteMany`
 *   write, the client being a `new PrismaClient()`, a value typed `PrismaClient`, a
 *   `$transaction` callback's client, or a value named `prisma` (`this.prisma`).
 *
 * The reader reads literals and names only: a model or table name built at run time, a computed
 * member (`models[name]`) or a receiver it cannot tell gives nothing. Whether a class is a model
 * or an entity, and which table it maps, is decided when linking (`link-data.ts`): a fact whose
 * table cannot be resolved there gives no edge. Columns are out of scope: an edge ends at a
 * table, never at a column. `confidence` is `extracted` when the model class or the receiver's
 * type is written at the call or in an annotation, `inferred` when the reader deduced it (a
 * variable a model call returned, a transaction's client, a client known by its name).
 */

type Confidence = DataAccessFact['confidence']

const LUCID_DB = '@adonisjs/lucid/services/db'
const LUCID_CLIENT_TYPES = new Set(['TransactionClientContract', 'QueryClientContract'])
const LUCID_STATIC_READS = new Set([
  'all',
  'find',
  'findOrFail',
  'findBy',
  'findByOrFail',
  'findMany',
  'findManyBy',
  'first',
  'firstOrFail',
  'firstOrNew',
  'fetchOrNewUpMany',
])
const LUCID_STATIC_WRITES = new Set([
  'create',
  'createQuietly',
  'createMany',
  'createManyQuietly',
  'updateOrCreate',
  'updateOrCreateMany',
  'firstOrCreate',
  'fetchOrCreateMany',
  'truncate',
])
/** Static calls whose answer is an instance of the model (`const p = await Project.find(1)`). */
const LUCID_INSTANCE_RESULTS = new Set([
  'find',
  'findOrFail',
  'findBy',
  'findByOrFail',
  'first',
  'firstOrFail',
  'firstOrNew',
  'create',
  'createQuietly',
  'updateOrCreate',
  'firstOrCreate',
])
const LUCID_QUERY_WRITES = new Set(['update', 'delete', 'del', 'increment', 'decrement'])
const LUCID_DB_WRITES = new Set([
  'insert',
  'multiInsert',
  'update',
  'delete',
  'del',
  'increment',
  'decrement',
  'truncate',
])
const LUCID_INSTANCE_WRITES = new Set(['save', 'delete'])
/** Instance methods that answer the instance, so a write may be chained after them. */
const LUCID_INSTANCE_CHAIN = new Set(['merge', 'fill', 'useTransaction'])

const TYPEORM = ['typeorm'] as const
const NEST_TYPEORM = ['@nestjs/typeorm'] as const
const TYPEORM_READS = new Set([
  'find',
  'findBy',
  'findOne',
  'findOneBy',
  'findOneOrFail',
  'findOneByOrFail',
  'findAndCount',
  'findAndCountBy',
  'findByIds',
  'count',
  'countBy',
  'exist',
  'exists',
  'existsBy',
  'sum',
  'average',
  'minimum',
  'maximum',
])
const TYPEORM_WRITES = new Set([
  'save',
  'insert',
  'update',
  'upsert',
  'delete',
  'remove',
  'softDelete',
  'softRemove',
  'restore',
  'recover',
  'increment',
  'decrement',
  'clear',
])
const TYPEORM_BUILDER_WRITES = new Set(['insert', 'update', 'delete', 'softDelete', 'restore'])

const PRISMA_CLIENT = ['@prisma/client'] as const
const PRISMA_READS = new Set([
  'findMany',
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'count',
  'aggregate',
  'groupBy',
])
const PRISMA_WRITES = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
  'delete',
  'deleteMany',
])
/** A client known by its name only: `prisma`, `this.prisma`, `db.prisma`. */
const PRISMA_NAME = /^prisma$/i

const FUNCTIONS = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']
const CLASSES = ['ClassDeclaration', 'ClassExpression']
const WRAPPERS = [
  'TSNonNullExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
  'ParenthesizedExpression',
  'ChainExpression',
]
/** Function scopes looked through for a name (a hostile file nests them as deep as it likes). */
const SCOPE_HOPS = 64
/** Calls followed down a receiver (`x.merge().fill().save()`, `X.query().where().first()`). */
const CHAIN_HOPS = 32

/** What a name holds, as far as the reader can tell from the code. */
type Binding =
  | { kind: 'model'; model: SymbolRef; confidence: Confidence }
  | { kind: 'repository'; model: SymbolRef; confidence: Confidence }
  | { kind: 'database'; confidence: Confidence }
  | { kind: 'prisma'; confidence: Confidence }

/**
 * Where a node is: the declaration it is in, the names its functions bind, and the `this.<name>`
 * members of its class. Each node gets its parent's scope, or a new one when it opens one, so
 * a lookup never scans the declarations of the file.
 */
type Scope = {
  declaration: Declaration | undefined
  /** The nearest function (or the file) and the names it binds. */
  fn: FunctionScope
  members: Map<string, Binding> | undefined
}
type FunctionScope = { bindings: Map<string, Binding>; outer: FunctionScope | undefined }

export function readDataAccess(
  program: SyntaxNode,
  symbols: FileSymbols,
  bounds: WalkBounds,
  frameworks: ReadonlySet<Framework>,
  limits: ExtractLimits = EXTRACT_LIMITS,
): DataAccessFact[] {
  const lucid = frameworks.has('adonis')
  const prisma = frameworks.has('prisma')
  const declarations = new Map<SyntaxNode, Declaration>()
  for (const declaration of symbols.declarations) declarations.set(declaration.node, declaration)
  const root: Scope = {
    declaration: undefined,
    fn: { bindings: new Map(), outer: undefined },
    members: undefined,
  }
  const scopes = new Map<SyntaxNode, Scope>()
  const facts: DataAccessFact[] = []
  const seen = new Set<string>()
  const add = (
    scope: Scope,
    access: DataAccessFact['access'],
    target: TableTarget,
    confidence: Confidence,
  ) => {
    const fact: DataAccessFact = { access, target, confidence, from: scope.declaration?.name }
    const id = JSON.stringify(fact)
    if (seen.has(id)) return
    seen.add(id)
    facts.push(fact)
  }

  /** A class of the file or a value import, as a static call names it (`Project.query()`). */
  const classRef = (name: string | undefined): SymbolRef | undefined => {
    if (name === undefined || name.length > limits.identifierLength) return undefined
    const imported = symbols.imports.get(name)
    if (imported) return imported.imported === '*' ? undefined : imported
    return symbols.classes.has(name) ? { local: name } : undefined
  }
  /** What a type annotation names: an import of either kind, or a class of the file. */
  const typeRef = (name: string | undefined): SymbolRef | undefined => {
    if (name === undefined || name.length > limits.identifierLength) return undefined
    const imported = symbols.imports.get(name) ?? symbols.typeImports.get(name)
    if (imported) return imported.imported === '*' ? undefined : imported
    return symbols.classes.has(name) ? { local: name } : undefined
  }
  const importOf = (name: string | undefined) =>
    name === undefined ? undefined : (symbols.imports.get(name) ?? symbols.typeImports.get(name))

  const lookup = (scope: Scope, name: string): Binding | undefined => {
    let fn: FunctionScope | undefined = scope.fn
    for (let hops = 0; fn && hops < SCOPE_HOPS; hops += 1) {
      const found = fn.bindings.get(name)
      if (found) return found
      fn = fn.outer
    }
    return undefined
  }

  /** The binding a parameter's or a property's annotation gives (`p: Project`, `Repository<User>`). */
  const fromAnnotation = (node: SyntaxNode | undefined): Binding | undefined => {
    const type = child(child(node, 'typeAnnotation'), 'typeAnnotation')
    if (!is(type, 'TSTypeReference')) return undefined
    const typeName = child(type, 'typeName')
    if (is(typeName, 'TSQualifiedName')) {
      // `Prisma.TransactionClient`
      const namespace = importOf(identifierName(child(typeName, 'left')))
      return namespace &&
        fromPackage(namespace.specifier, PRISMA_CLIENT) &&
        identifierName(child(typeName, 'right')) === 'TransactionClient'
        ? { kind: 'prisma', confidence: 'extracted' }
        : undefined
    }
    const name = identifierName(typeName)
    const imported = importOf(name)
    if (imported && fromPackage(imported.specifier, TYPEORM)) {
      if (imported.imported !== 'Repository') return undefined
      const args = child(type, 'typeArguments') ?? child(type, 'typeParameters')
      const entity = children(args, 'params')[0]
      const model = is(entity, 'TSTypeReference')
        ? typeRef(identifierName(child(entity, 'typeName')))
        : undefined
      return model ? { kind: 'repository', model, confidence: 'extracted' } : undefined
    }
    if (imported && fromPackage(imported.specifier, PRISMA_CLIENT)) {
      return imported.imported === 'PrismaClient'
        ? { kind: 'prisma', confidence: 'extracted' }
        : undefined
    }
    if (imported?.specifier.startsWith('@adonisjs/lucid')) {
      return LUCID_CLIENT_TYPES.has(imported.imported)
        ? { kind: 'database', confidence: 'extracted' }
        : undefined
    }
    const model = lucid ? typeRef(name) : undefined
    return model ? { kind: 'model', model, confidence: 'extracted' } : undefined
  }

  /** `this.<name>` of a class: injected repositories, typed clients. */
  const membersOf = (node: SyntaxNode): Map<string, Binding> => {
    const members = new Map<string, Binding>()
    const read = (member: SyntaxNode, name: string | undefined) => {
      if (name === undefined) return
      const inject = decoratorsFrom(member, symbols, NEST_TYPEORM).find(
        (call) => call.name === 'InjectRepository',
      )
      const injected = inject && symbolRef(inject.args[0], symbols)
      const binding: Binding | undefined = injected
        ? { kind: 'repository', model: injected, confidence: 'extracted' }
        : fromAnnotation(is(member, 'TSParameterProperty') ? child(member, 'parameter') : member)
      if (binding && binding.kind !== 'model') members.set(name, binding)
    }
    for (const member of children(child(node, 'body'), 'body')) {
      if (is(member, 'PropertyDefinition')) {
        read(member, propertyName(child(member, 'key'), member.computed === true))
      } else if (is(member, 'MethodDefinition') && member.kind === 'constructor') {
        for (const param of children(child(member, 'value'), 'params')) {
          if (is(param, 'TSParameterProperty')) {
            read(param, identifierName(child(param, 'parameter')))
          }
        }
      }
    }
    return members
  }

  /** How sure the reader is that `node` is a Prisma client, or undefined when it is not one. */
  const prismaClient = (node: SyntaxNode | undefined, scope: Scope): Confidence | undefined => {
    const value = unwrap(node)
    const name = identifierName(value)
    if (name !== undefined) {
      const binding = lookup(scope, name)
      if (binding) return binding.kind === 'prisma' ? binding.confidence : undefined
      return PRISMA_NAME.test(name) ? 'inferred' : undefined
    }
    if (!is(value, 'MemberExpression') || value.computed === true) return undefined
    const property = identifierName(child(value, 'property'))
    if (property === undefined) return undefined
    if (is(child(value, 'object'), 'ThisExpression')) {
      const member = scope.members?.get(property)
      if (member) return member.kind === 'prisma' ? member.confidence : undefined
    }
    return PRISMA_NAME.test(property) ? 'inferred' : undefined
  }

  /** How sure the reader is that `node` is Lucid's `db` or a query client of it. */
  const lucidDatabase = (node: SyntaxNode | undefined, scope: Scope): Confidence | undefined => {
    const name = identifierName(unwrap(node))
    if (name === undefined) return undefined
    const binding = lookup(scope, name)
    if (binding) return binding.kind === 'database' ? binding.confidence : undefined
    const imported = symbols.imports.get(name)
    return imported?.specifier === LUCID_DB && imported.imported === 'default'
      ? 'extracted'
      : undefined
  }

  /** The repository `node` is, and how sure the reader is of its entity. */
  const repositoryOf = (
    node: SyntaxNode | undefined,
    scope: Scope,
  ): { model: SymbolRef; confidence: Confidence } | undefined => {
    const value = unwrap(node)
    if (is(value, 'CallExpression')) {
      const callee = unwrap(child(value, 'callee'))
      if (!is(callee, 'MemberExpression') || callee.computed === true) return undefined
      if (identifierName(child(callee, 'property')) !== 'getRepository') return undefined
      const model = symbolRef(children(value, 'arguments')[0], symbols)
      return model ? { model, confidence: 'extracted' } : undefined
    }
    const name = identifierName(value)
    let binding: Binding | undefined
    if (name !== undefined) binding = lookup(scope, name)
    else if (
      is(value, 'MemberExpression') &&
      value.computed !== true &&
      is(child(value, 'object'), 'ThisExpression')
    ) {
      const property = identifierName(child(value, 'property'))
      binding = property === undefined ? undefined : scope.members?.get(property)
    }
    return binding?.kind === 'repository' ? binding : undefined
  }

  /** The binding a variable gets from its initializer (`await Project.findOrFail(id)`). */
  const fromInit = (init: SyntaxNode | undefined, scope: Scope): Binding | undefined => {
    const value = unwrap(init)
    if (is(value, 'NewExpression')) {
      const name = identifierName(unwrap(child(value, 'callee')))
      const imported = importOf(name)
      if (imported && fromPackage(imported.specifier, PRISMA_CLIENT)) {
        return imported.imported === 'PrismaClient'
          ? { kind: 'prisma', confidence: 'extracted' }
          : undefined
      }
      const model = lucid ? classRef(name) : undefined
      return model ? { kind: 'model', model, confidence: 'extracted' } : undefined
    }
    if (!is(value, 'CallExpression')) return undefined
    const repository = repositoryOf(value, scope)
    if (repository) return { kind: 'repository', model: repository.model, confidence: 'inferred' }
    if (!lucid) return undefined
    // `Model.find(...)`, or `Model.query()....first()`: an instance of the model.
    let call: SyntaxNode | undefined = value
    let last: string | undefined
    for (let hops = 0; call && hops < CHAIN_HOPS; hops += 1) {
      const callee = unwrap(child(call, 'callee'))
      if (!is(callee, 'MemberExpression') || callee.computed === true) return undefined
      const method = identifierName(child(callee, 'property'))
      last ??= method
      const object = unwrap(child(callee, 'object'))
      if (is(object, 'CallExpression')) {
        call = object
        continue
      }
      const model = classRef(identifierName(object))
      if (!model || lookup(scope, identifierName(object) as string)) return undefined
      const direct = call === value && method !== undefined && LUCID_INSTANCE_RESULTS.has(method)
      const queried = method === 'query' && (last === 'first' || last === 'firstOrFail')
      return direct || queried ? { kind: 'model', model, confidence: 'inferred' } : undefined
    }
    return undefined
  }

  /** The parameters of a function: typed ones, and the client a transaction callback gets. */
  const bindParams = (fn: SyntaxNode, parent: SyntaxNode | undefined, scope: Scope) => {
    const params = children(fn, 'params')
    for (const param of params) {
      let target = is(param, 'TSParameterProperty') ? child(param, 'parameter') : param
      if (is(target, 'AssignmentPattern')) target = child(target, 'left')
      const name = identifierName(target)
      const binding = name === undefined ? undefined : fromAnnotation(target)
      if (name !== undefined && binding) scope.fn.bindings.set(name, binding)
    }
    const first = identifierName(params[0])
    if (first === undefined || !is(parent, 'CallExpression')) return
    if (!children(parent, 'arguments').includes(fn)) return
    const callee = unwrap(child(parent, 'callee'))
    if (!is(callee, 'MemberExpression') || callee.computed === true) return
    const method = identifierName(child(callee, 'property'))
    const outer: Scope = { ...scope, fn: scope.fn.outer ?? scope.fn }
    if (method === 'transaction' && lucid && lucidDatabase(child(callee, 'object'), outer)) {
      scope.fn.bindings.set(first, { kind: 'database', confidence: 'inferred' })
    } else if (
      method === '$transaction' &&
      prisma &&
      prismaClient(child(callee, 'object'), outer)
    ) {
      scope.fn.bindings.set(first, { kind: 'prisma', confidence: 'inferred' })
    }
  }

  /**
   * The methods called one after the other on what `node` answers (`.where().delete()`), read
   * from its ancestors: at most as many as the walk goes deep.
   */
  const chainedAfter = (node: SyntaxNode, ancestors: readonly SyntaxNode[]): string[] => {
    const names: string[] = []
    let current: SyntaxNode = node
    for (let index = ancestors.length - 1; index >= 0; index -= 1) {
      const parent = ancestors[index] as SyntaxNode
      if (is(parent, ...WRAPPERS)) {
        current = parent
        continue
      }
      const call = ancestors[index - 1]
      if (!is(parent, 'MemberExpression') || parent.computed === true) break
      if (parent.object !== current || !is(call, 'CallExpression') || call.callee !== parent) break
      const name = identifierName(child(parent, 'property'))
      if (name !== undefined) names.push(name)
      current = call
      index -= 1
    }
    return names
  }
  const anyOf = (names: readonly string[], set: ReadonlySet<string>) =>
    names.some((name) => set.has(name))

  const readLucid = (
    node: SyntaxNode,
    ancestors: readonly SyntaxNode[],
    scope: Scope,
    method: string,
    object: SyntaxNode | undefined,
  ) => {
    const database = lucidDatabase(object, scope)
    if (database !== undefined) {
      if (method !== 'from' && method !== 'table') return
      const table = stringValue(children(node, 'arguments')[0])
      if (table === undefined || table.length > limits.identifierLength) return
      const writes = method === 'table' || anyOf(chainedAfter(node, ancestors), LUCID_DB_WRITES)
      add(scope, writes ? 'writes' : 'reads', { orm: 'sql', table }, database)
      return
    }
    if (LUCID_INSTANCE_WRITES.has(method)) {
      // `project.save()`, `project.merge({...}).save()`
      let receiver = object
      for (let hops = 0; is(receiver, 'CallExpression') && hops < CHAIN_HOPS; hops += 1) {
        const callee = unwrap(child(receiver, 'callee'))
        if (!is(callee, 'MemberExpression') || callee.computed === true) return
        const name = identifierName(child(callee, 'property'))
        if (name === undefined || !LUCID_INSTANCE_CHAIN.has(name)) return
        receiver = unwrap(child(callee, 'object'))
      }
      const name = identifierName(receiver)
      const binding = name === undefined ? undefined : lookup(scope, name)
      if (binding?.kind === 'model') {
        add(scope, 'writes', { orm: 'lucid', model: binding.model }, binding.confidence)
        return
      }
    }
    const name = identifierName(object)
    // A local name hides the class of the same name.
    if (name === undefined || lookup(scope, name)) return
    const model = classRef(name)
    if (!model) return
    let access: DataAccessFact['access'] | undefined
    if (LUCID_STATIC_READS.has(method)) access = 'reads'
    else if (LUCID_STATIC_WRITES.has(method)) access = 'writes'
    else if (method === 'query') {
      access = anyOf(chainedAfter(node, ancestors), LUCID_QUERY_WRITES) ? 'writes' : 'reads'
    }
    if (access) add(scope, access, { orm: 'lucid', model }, 'extracted')
  }

  const readTypeorm = (
    node: SyntaxNode,
    ancestors: readonly SyntaxNode[],
    scope: Scope,
    method: string,
    object: SyntaxNode | undefined,
  ) => {
    let access: DataAccessFact['access'] | undefined
    if (TYPEORM_READS.has(method)) access = 'reads'
    else if (TYPEORM_WRITES.has(method)) access = 'writes'
    else if (method === 'createQueryBuilder') {
      access = anyOf(chainedAfter(node, ancestors), TYPEORM_BUILDER_WRITES) ? 'writes' : 'reads'
    }
    if (!access) return
    const repository = repositoryOf(object, scope)
    if (repository) {
      add(scope, access, { orm: 'typeorm', model: repository.model }, repository.confidence)
    }
  }

  const readPrisma = (scope: Scope, method: string, object: SyntaxNode | undefined) => {
    const access = PRISMA_READS.has(method)
      ? 'reads'
      : PRISMA_WRITES.has(method)
        ? 'writes'
        : undefined
    if (!access || !is(object, 'MemberExpression') || object.computed === true) return
    const accessor = identifierName(child(object, 'property'))
    if (accessor === undefined || accessor.startsWith('$')) return
    if (accessor.length > limits.identifierLength) return
    const confidence = prismaClient(child(object, 'object'), scope)
    if (confidence) add(scope, access, { orm: 'prisma', accessor }, confidence)
  }

  walk(program, bounds, (node, ancestors) => {
    const parent = ancestors[ancestors.length - 1]
    const outer = (parent && scopes.get(parent)) ?? root
    let scope = outer
    const declaration = declarations.get(node)
    const isFunction = is(node, ...FUNCTIONS)
    const isClass = is(node, ...CLASSES)
    if (declaration || isFunction || isClass) {
      scope = {
        declaration: declaration ?? outer.declaration,
        fn: isFunction ? { bindings: new Map(), outer: outer.fn } : outer.fn,
        members: isClass ? membersOf(node) : outer.members,
      }
      if (isFunction) bindParams(node, parent, scope)
    }
    scopes.set(node, scope)
    if (is(node, 'VariableDeclarator')) {
      const name = identifierName(child(node, 'id'))
      const binding = name === undefined ? undefined : fromInit(child(node, 'init'), scope)
      if (name !== undefined && binding) scope.fn.bindings.set(name, binding)
      return undefined
    }
    if (!is(node, 'CallExpression')) return undefined
    const callee = unwrap(child(node, 'callee'))
    if (!is(callee, 'MemberExpression') || callee.computed === true) return undefined
    const method = identifierName(child(callee, 'property'))
    if (method === undefined) return undefined
    const object = unwrap(child(callee, 'object'))
    if (lucid) readLucid(node, ancestors, scope, method, object)
    readTypeorm(node, ancestors, scope, method, object)
    if (prisma) readPrisma(scope, method, object)
    return undefined
  })
  return facts
}
