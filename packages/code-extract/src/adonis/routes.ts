import { CODE_MAP_LIMITS, HTTP_METHODS, type HttpMethod } from '@coreloom-uml/codemap'
import type { NamedMiddlewareFact, RouteFact, SymbolRef } from '../facts.ts'
import { EXTRACT_LIMITS, type ExtractLimits } from '../limits.ts'
import { type FileSymbols, lazyImportSpecifier } from '../symbols.ts'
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
} from '../syntax.ts'

/**
 * AdonisJS routes (`@adonisjs/core/services/router`), read the way the router builds them:
 * `router.get/post/put/patch/delete/any/route(...)`, `router.resource(...)` (with `only`,
 * `except`, `apiOnly`, `params`), groups and their `prefix`, each prefix prepended as the router
 * does (`#computePattern` in `@adonisjs/http-server`). The controller is what the handler names:
 * `[() => import('#app/x'), 'method']`, a lazy-import constant, an imported class, or the magic
 * string `'#app/x.method'`. Only literals are read: a path built at run time is left out.
 */

export const ROUTER_MODULE = '@adonisjs/core/services/router'

/** Longest call chain read (`router.get(...).as(...).use(...)...`); a longer one is left out. */
const MAX_CHAIN = 64
/** Groups nested deeper than this are left out. */
const MAX_GROUP_DEPTH = 32

const VERBS: Record<string, HttpMethod[]> = {
  get: ['GET'],
  post: ['POST'],
  put: ['PUT'],
  patch: ['PATCH'],
  delete: ['DELETE'],
  any: ['ANY'],
}

type Pending = {
  methods: HttpMethod[]
  pattern: string
  prefixes: string[]
  handler: RouteFact['handler']
  /** Each name once, at most `middlewarePerRoute` (`addMiddleware`). */
  middleware: Set<string>
  /** A resource's action (`index`, `store`...), for `only`, `except` and `use(actions, ...)`. */
  action?: string
  deleted: boolean
  /** Its pattern grew past `CODE_MAP_LIMITS.routePath` (`.params()`): dropped and counted. */
  tooLong?: boolean
  node: SyntaxNode
}

/**
 * Shared by every block of one file: the routes it may still declare (`routesPerFile`) and how
 * many it declared past that, which are dropped and counted.
 */
type RouteBudget = { left: number; dropped: number }

type Context = {
  router: string
  symbols: FileSymbols
  limits: ExtractLimits
  budget: RouteBudget
}

/** `routes` when the file may still declare them all, else none (counted in `dropped`). */
function withinBudget(routes: Pending[], budget: RouteBudget): Pending[] | undefined {
  if (routes.length > budget.left) {
    budget.dropped += routes.length
    return undefined
  }
  budget.left -= routes.length
  return routes
}

/** Adds middleware names to a route: each once, at most `max` in all. */
function addMiddleware(route: Pending, names: readonly string[], max: number) {
  for (const name of names) {
    if (route.middleware.size >= max) return
    route.middleware.add(name)
  }
}

/** `dropSlash` of the router: one leading slash, no trailing one, `/` alone kept. */
function dropSlash(input: string): string {
  if (input === '/') return '/'
  return `/${input.replace(/^\//, '').replace(/\/$/, '')}`
}

/** The router's `#computePattern`: the prefixes, last added first, then the pattern. */
function computePattern(pattern: string, prefixes: readonly string[]): string {
  const own = dropSlash(pattern)
  const prefix = [...prefixes].reverse().map(dropSlash).join('')
  return prefix ? `${prefix}${own === '/' ? '' : own}` : own
}

function methodsOf(node: SyntaxNode | undefined): HttpMethod[] {
  const list = unwrap(node)
  const raw = is(list, 'ArrayExpression')
    ? children(list, 'elements').map((item) => stringValue(item))
    : [stringValue(list)]
  const methods: HttpMethod[] = []
  for (const value of raw) {
    const upper = value?.toUpperCase()
    const method = HTTP_METHODS.find((known) => known === upper)
    if (method && !methods.includes(method)) methods.push(method)
  }
  return methods
}

/** What a controller expression names: a lazy import, an imported class, a class of the file. */
export function controllerRef(
  node: SyntaxNode | undefined,
  symbols: FileSymbols,
): SymbolRef | undefined {
  const value = unwrap(node)
  const lazy = lazyImportSpecifier(value)
  if (lazy !== undefined) return { specifier: lazy, imported: 'default' }
  const name = identifierName(value)
  if (name === undefined) return undefined
  const lazyConst = symbols.lazyImports.get(name)
  if (lazyConst !== undefined) return { specifier: lazyConst, imported: 'default' }
  const imported = symbols.imports.get(name)
  if (imported !== undefined) return imported
  return symbols.declarations.some((item) => item.name === name && item.kind === 'class')
    ? { local: name }
    : undefined
}

function handlerOf(node: SyntaxNode | undefined, symbols: FileSymbols): RouteFact['handler'] {
  const value = unwrap(node)
  const magic = stringValue(value)
  if (magic !== undefined) {
    const dot = magic.lastIndexOf('.')
    if (dot <= 0) return undefined
    return {
      controller: { specifier: magic.slice(0, dot), imported: 'default' },
      method: magic.slice(dot + 1),
    }
  }
  if (is(value, 'ArrayExpression')) {
    const [first, second] = children(value, 'elements')
    const controller = controllerRef(first, symbols)
    if (!controller) return undefined
    return { controller, method: stringValue(second) ?? 'handle' }
  }
  const controller = controllerRef(value, symbols)
  return controller ? { controller, method: 'handle' } : undefined
}

/** `middleware.auth()`, `middleware.auth({...})`, or a list of them: the names, at most `max`. */
function middlewareNames(node: SyntaxNode | undefined, max: number): string[] {
  const value = unwrap(node)
  const items = is(value, 'ArrayExpression') ? children(value, 'elements') : value ? [value] : []
  const names = new Set<string>()
  for (const item of items) {
    if (names.size >= max) break
    const call = unwrap(item)
    if (!is(call, 'CallExpression')) continue
    const path = memberPath(child(call, 'callee'))
    if (path?.length === 2 && path[0] === 'middleware' && path[1] !== undefined) names.add(path[1])
  }
  return [...names]
}

/** `a.b(...).c(...).d(...)`: the base (`a.b(...)`'s callee object `a`) and each call in order. */
function unrollChain(
  expression: SyntaxNode,
):
  | { base: SyntaxNode; calls: { name: string; args: SyntaxNode[]; node: SyntaxNode }[] }
  | undefined {
  const calls: { name: string; args: SyntaxNode[]; node: SyntaxNode }[] = []
  let current = unwrap(expression)
  while (is(current, 'CallExpression')) {
    if (calls.length >= MAX_CHAIN) return undefined
    const callee = unwrap(child(current, 'callee'))
    if (!is(callee, 'MemberExpression')) return undefined
    const name = propertyName(child(callee, 'property'), callee.computed === true)
    if (name === undefined) return undefined
    calls.unshift({ name, args: children(current, 'arguments'), node: current })
    current = unwrap(child(callee, 'object'))
  }
  return current ? { base: current, calls } : undefined
}

const RESOURCE_ACTIONS: {
  action: string
  suffix: string
  methods: HttpMethod[]
  member: boolean
}[] = [
  { action: 'index', suffix: '', methods: ['GET'], member: false },
  { action: 'create', suffix: '/create', methods: ['GET'], member: false },
  { action: 'store', suffix: '', methods: ['POST'], member: false },
  { action: 'show', suffix: '/:id', methods: ['GET'], member: true },
  { action: 'edit', suffix: '/:id/edit', methods: ['GET'], member: true },
  { action: 'update', suffix: '/:id', methods: ['PUT', 'PATCH'], member: true },
  { action: 'destroy', suffix: '/:id', methods: ['DELETE'], member: true },
]

/** `photos` → `photo_id`, the router's parameter of a parent resource. */
function resourceId(resource: string): string {
  const snake = resource
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/-/g, '_')
    .toLowerCase()
  return `${singular(snake)}_id`
}

function singular(word: string): string {
  if (/ies$/.test(word)) return `${word.slice(0, -3)}y`
  if (/(?:ss|sh|ch|x|z)es$/.test(word)) return word.slice(0, -2)
  if (/s$/.test(word) && !/ss$/.test(word)) return word.slice(0, -1)
  return word
}

function resourceRoutes(
  call: SyntaxNode,
  args: SyntaxNode[],
  context: Context,
  shallow: boolean,
): Pending[] | undefined {
  const name = stringValue(args[0])?.replace(/^\//, '').replace(/\/$/, '')
  if (!name) return undefined
  const resources = name.split('.')
  // Names past `identifierLength` are left out before `resourceId` runs its patterns on them.
  if (resources.some((resource) => resource.length > context.limits.identifierLength)) {
    return undefined
  }
  const controller = controllerRef(args[1], context.symbols)
  const main = resources.pop() as string
  const parents = resources.map((resource) => `${resource}/:${resourceId(resource)}`)
  const base = `${parents.join('/')}/${main}`
  return RESOURCE_ACTIONS.map(({ action, suffix, methods, member }) => ({
    methods,
    pattern: `${shallow && member ? main : base}${suffix}`,
    prefixes: [],
    handler: controller ? { controller, method: action } : undefined,
    middleware: new Set<string>(),
    action,
    deleted: false,
    node: call,
  }))
}

function actionsOf(node: SyntaxNode | undefined): string[] {
  const value = unwrap(node)
  if (is(value, 'ArrayExpression')) {
    return children(value, 'elements').flatMap((item) => stringValue(item) ?? [])
  }
  const one = stringValue(value)
  return one === undefined ? [] : [one]
}

/** Applies one chained call (`.prefix`, `.use`, `.only`...) to the routes it is called on. */
function applyCall(routes: Pending[], name: string, args: SyntaxNode[], limits: ExtractLimits) {
  const live = routes.filter((route) => !route.deleted)
  switch (name) {
    case 'prefix': {
      const prefix = stringValue(args[0])
      if (prefix !== undefined) for (const route of routes) route.prefixes.push(prefix)
      return
    }
    case 'use':
    case 'middleware': {
      // A resource takes `(actions, middleware)`; a route or a group takes `(middleware)`.
      const isResource = routes.some((route) => route.action !== undefined) && args.length >= 2
      const max = limits.middlewarePerRoute
      if (isResource) {
        const actions = stringValue(args[0]) === '*' ? null : actionsOf(args[0])
        const names = middlewareNames(args[1], max)
        for (const route of live) {
          if (actions === null || actions.some((action) => route.action === action)) {
            addMiddleware(route, names, max)
          }
        }
      } else {
        const names = middlewareNames(args[0], max)
        for (const route of routes) addMiddleware(route, names, max)
      }
      return
    }
    case 'only':
    case 'except': {
      const actions = actionsOf(args[0])
      for (const route of routes) {
        const listed = actions.some((action) => route.action === action)
        if (name === 'only' ? !listed : listed) route.deleted = true
      }
      return
    }
    case 'apiOnly':
      for (const route of routes) {
        if (route.action === 'create' || route.action === 'edit') route.deleted = true
      }
      return
    case 'params': {
      const map = unwrap(args[0])
      for (const property of children(map, 'properties')) {
        const resource = propertyName(child(property, 'key'))
        const param = stringValue(child(property, 'value'))
        if (resource === undefined || param === undefined) continue
        const pattern = new RegExp(`(^|/)${escapeRegExp(resource)}/:[^/]+`)
        for (const route of routes) {
          if (route.tooLong) continue
          // A function: `$&`, `$'` or `$1` in the parameter's name stay text.
          route.pattern = route.pattern.replace(
            pattern,
            (_match, lead: string) => `${lead}${resource}/:${param}`,
          )
          if (route.pattern.length > CODE_MAP_LIMITS.routePath) {
            route.tooLong = true
            route.deleted = true
          }
        }
      }
      return
    }
    default:
      // `as`, `where`, `domain`, `tap`...: nothing a map holds.
      return
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The routes one expression declares, or an empty list when it declares none. */
function routesOfExpression(expression: SyntaxNode, context: Context, depth: number): Pending[] {
  const chain = unrollChain(expression)
  if (!chain || chain.calls.length === 0) return []
  if (identifierName(chain.base) !== context.router) return []
  const [first, ...rest] = chain.calls as [(typeof chain.calls)[number], ...typeof chain.calls]
  let routes: Pending[] | undefined
  const verb = VERBS[first.name]
  if (verb) {
    const pattern = stringValue(first.args[0])
    if (pattern !== undefined) {
      routes = [
        {
          methods: verb,
          pattern,
          prefixes: [],
          handler: handlerOf(first.args[1], context.symbols),
          middleware: new Set(),
          deleted: false,
          node: first.node,
        },
      ]
    }
  } else if (first.name === 'route') {
    const pattern = stringValue(first.args[0])
    const methods = methodsOf(first.args[1])
    if (pattern !== undefined && methods.length > 0) {
      routes = [
        {
          methods,
          pattern,
          prefixes: [],
          handler: handlerOf(first.args[2], context.symbols),
          middleware: new Set(),
          deleted: false,
          node: first.node,
        },
      ]
    }
  } else if (first.name === 'resource' || first.name === 'shallowResource') {
    routes = resourceRoutes(first.node, first.args, context, first.name === 'shallowResource')
  } else if (first.name === 'group' && depth < MAX_GROUP_DEPTH) {
    // Its routes were counted against the budget one by one.
    routes = routesOfCallback(first.args[0], context, depth + 1)
  }
  if (routes && first.name !== 'group') routes = withinBudget(routes, context.budget)
  if (!routes) return []
  for (const call of rest) applyCall(routes, call.name, call.args, context.limits)
  return routes
}

/** The routes a group's callback declares, statement by statement. */
function routesOfCallback(
  node: SyntaxNode | undefined,
  context: Context,
  depth: number,
): Pending[] {
  const fn = unwrap(node)
  if (!is(fn, 'ArrowFunctionExpression', 'FunctionExpression')) return []
  const body = child(fn, 'body')
  if (!is(body, 'BlockStatement')) return body ? routesOfExpression(body, context, depth) : []
  return routesOfStatements(children(body, 'body'), context, depth)
}

/** The context of a block, with the lazy-import constants it declares (`const c = () => import(...)`). */
function withBlockLazyImports(statements: SyntaxNode[], context: Context): Context {
  const local = new Map<string, string>()
  for (const statement of statements) {
    if (!is(statement, 'VariableDeclaration')) continue
    for (const declarator of children(statement, 'declarations')) {
      const name = identifierName(child(declarator, 'id'))
      const specifier = lazyImportSpecifier(child(declarator, 'init'))
      if (name !== undefined && specifier !== undefined) local.set(name, specifier)
    }
  }
  if (local.size === 0) return context
  const lazyImports = new Map([...context.symbols.lazyImports, ...local])
  return { ...context, symbols: { ...context.symbols, lazyImports } }
}

function routesOfStatements(statements: SyntaxNode[], outer: Context, depth: number): Pending[] {
  const context = withBlockLazyImports(statements, outer)
  const routes: Pending[] = []
  for (const statement of statements) {
    if (is(statement, 'ExpressionStatement')) {
      const expression = child(statement, 'expression')
      if (expression) routes.push(...routesOfExpression(expression, context, depth))
    } else if (is(statement, 'BlockStatement') && depth < MAX_GROUP_DEPTH) {
      routes.push(...routesOfStatements(children(statement, 'body'), context, depth + 1))
    }
  }
  return routes
}

/** The local name of the router, when the file imports it. */
export function routerName(symbols: FileSymbols): string | undefined {
  for (const [local, binding] of symbols.imports) {
    if (binding.specifier === ROUTER_MODULE && binding.imported === 'default') return local
  }
  return undefined
}

/**
 * The routes of a file, and how many it declared that were left out: past
 * `limits.routesPerFile`, or with a path longer than `CODE_MAP_LIMITS.routePath`.
 */
export function readRoutes(
  program: SyntaxNode,
  symbols: FileSymbols,
  limits: ExtractLimits = EXTRACT_LIMITS,
): { routes: RouteFact[]; dropped: number } {
  const router = routerName(symbols)
  if (router === undefined) return { routes: [], dropped: 0 }
  const budget: RouteBudget = { left: limits.routesPerFile, dropped: 0 }
  const pending = routesOfStatements(
    children(program, 'body'),
    { router, symbols, limits, budget },
    0,
  )
  const facts: RouteFact[] = []
  let dropped = budget.dropped
  for (const route of pending) {
    if (route.tooLong) dropped += 1
    if (route.deleted) continue
    const path = computePattern(route.pattern, route.prefixes)
    if (path.length > CODE_MAP_LIMITS.routePath) {
      dropped += 1
      continue
    }
    for (const method of route.methods) {
      facts.push({
        method,
        path,
        line: lineOf(route.node),
        start: route.node.start,
        end: route.node.end,
        ...(route.handler ? { handler: route.handler } : {}),
        middleware: [...route.middleware],
      })
    }
  }
  return { routes: facts, dropped }
}

/**
 * The router's named middleware (`export const middleware = router.named({ auth: () =>
 * import('#app/auth/middleware/auth-middleware') })`, in `start/kernel.ts`).
 */
export function readNamedMiddleware(
  program: SyntaxNode,
  symbols: FileSymbols,
): NamedMiddlewareFact[] {
  const router = routerName(symbols)
  if (router === undefined) return []
  const facts: NamedMiddlewareFact[] = []
  for (const statement of children(program, 'body')) {
    const declaration = is(statement, 'ExportNamedDeclaration')
      ? child(statement, 'declaration')
      : statement
    const inits = is(declaration, 'VariableDeclaration')
      ? children(declaration, 'declarations').map((item) => child(item, 'init'))
      : is(declaration, 'ExpressionStatement')
        ? [child(declaration, 'expression')]
        : []
    for (const init of inits) {
      const call = unwrap(init)
      if (!is(call, 'CallExpression')) continue
      const path = memberPath(child(call, 'callee'))
      if (path?.length !== 2 || path[0] !== router || path[1] !== 'named') continue
      for (const property of children(unwrap(children(call, 'arguments')[0]), 'properties')) {
        const name = propertyName(child(property, 'key'))
        const target = controllerRef(child(property, 'value'), symbols)
        if (name !== undefined && target && 'specifier' in target) facts.push({ name, target })
      }
    }
  }
  return facts
}
