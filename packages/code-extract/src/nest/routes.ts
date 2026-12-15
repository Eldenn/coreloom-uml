import { CODE_MAP_LIMITS, type HttpMethod } from '@coreloom-uml/codemap'
import {
  annotatedClass,
  type DecoratorCall,
  decoratorsFrom,
  literalStrings,
  objectProperty,
  symbolRef,
} from '../decorators.ts'
import type { RouteFact, SymbolRef } from '../facts.ts'
import { EXTRACT_LIMITS, type ExtractLimits } from '../limits.ts'
import type { FileSymbols } from '../symbols.ts'
import { child, children, is, lineOf, propertyName, type SyntaxNode } from '../syntax.ts'

/**
 * NestJS routes, read the way `@nestjs/core`'s router explorer builds them: a class decorated
 * with `@Controller(prefix)` (a string, an array of them, or `{ path }`), and its methods
 * decorated with `@Get(path)`, `@Post`, `@Put`, `@Patch`, `@Delete`, `@Options`, `@Head` and
 * `@All` (a string or an array), every prefix joined with every path. The application's global
 * prefix (`main.ts`) is added when the routes are linked (`nestRoutePath`). Each route carries the
 * guards of `@UseGuards` (the class's, then the method's) and the classes its handler takes with
 * `@Body()`, `@Query()` or `@Param()`. Only literal paths are read: a controller or a method
 * whose path is computed is left out, and counted.
 */

export const NEST_COMMON = ['@nestjs/common'] as const

const VERBS: Record<string, HttpMethod> = {
  Get: 'GET',
  Post: 'POST',
  Put: 'PUT',
  Patch: 'PATCH',
  Delete: 'DELETE',
  Options: 'OPTIONS',
  Head: 'HEAD',
  All: 'ANY',
}

const INPUTS = new Set(['Body', 'Query', 'Param'])

/** `@nestjs/core`'s path joining: each part without its slashes, joined by one, `/` alone kept. */
export function joinNestPath(parts: readonly string[]): string {
  const kept: string[] = []
  for (const part of parts) {
    let start = 0
    let end = part.length
    while (start < end && part[start] === '/') start += 1
    while (end > start && part[end - 1] === '/') end -= 1
    if (end > start) kept.push(part.slice(start, end))
  }
  return `/${kept.join('/')}`
}

/** The prefixes of `@Controller(...)`: `''` without one, undefined when one is computed. */
function controllerPaths(call: DecoratorCall): string[] | undefined {
  const argument = call.args[0]
  if (is(argument, 'ObjectExpression')) return literalStrings(objectProperty(argument, 'path'))
  return literalStrings(argument)
}

/**
 * The guards `@UseGuards(A, B)` names: classes, imported or of the file (`new A()` too), each
 * once, at most `max`: an argument list of a thousand copies of one guard stops reading at once.
 */
function guardsOf(
  calls: readonly DecoratorCall[],
  symbols: FileSymbols,
  max: number,
  start: readonly SymbolRef[] = [],
): SymbolRef[] {
  const guards = [...start]
  const seen = new Set(guards.map((ref) => JSON.stringify(ref)))
  for (const call of calls) {
    if (call.name !== 'UseGuards') continue
    for (const argument of call.args) {
      if (guards.length >= max) return guards
      const value = is(argument, 'NewExpression') ? child(argument, 'callee') : argument
      const ref = symbolRef(value, symbols)
      if (!ref) continue
      const id = JSON.stringify(ref)
      if (seen.has(id)) continue
      seen.add(id)
      guards.push(ref)
    }
  }
  return guards
}

/** The classes a handler takes through `@Body()`, `@Query()` and `@Param()`. */
function inputsOf(method: SyntaxNode, symbols: FileSymbols): SymbolRef[] {
  const inputs: SymbolRef[] = []
  for (const param of children(child(method, 'value'), 'params')) {
    const target = is(param, 'AssignmentPattern') ? child(param, 'left') : param
    const decorators = decoratorsFrom(target, symbols, NEST_COMMON)
    if (!decorators.some((call) => INPUTS.has(call.name))) continue
    const ref = annotatedClass(target, symbols)
    if (ref) inputs.push(ref)
  }
  return inputs
}

/** Each reference once, at most `max`. */
function capped(refs: readonly SymbolRef[], max: number): SymbolRef[] {
  const seen = new Set<string>()
  const kept: SymbolRef[] = []
  for (const ref of refs) {
    const id = JSON.stringify(ref)
    if (seen.has(id)) continue
    seen.add(id)
    kept.push(ref)
    if (kept.length >= max) break
  }
  return kept
}

export function readNestRoutes(
  symbols: FileSymbols,
  limits: ExtractLimits = EXTRACT_LIMITS,
): { routes: RouteFact[]; dropped: number } {
  const routes: RouteFact[] = []
  let dropped = 0
  let left = limits.routesPerFile
  for (const declaration of symbols.declarations) {
    if (declaration.kind !== 'class') continue
    const node = declaration.node
    if (!is(node, 'ClassDeclaration', 'ClassExpression')) continue
    const classDecorators = decoratorsFrom(node, symbols, NEST_COMMON)
    const controller = classDecorators.find((call) => call.name === 'Controller')
    if (!controller) continue
    const prefixes = controllerPaths(controller)
    // Read once per class, capped: every route of the class starts from this list.
    const classGuards = guardsOf(classDecorators, symbols, limits.middlewarePerRoute)
    for (const member of children(child(node, 'body'), 'body')) {
      if (!is(member, 'MethodDefinition') || member.kind !== 'method') continue
      const name = propertyName(child(member, 'key'), member.computed === true)
      if (name === undefined || name.length > limits.identifierLength) continue
      const decorators = decoratorsFrom(member, symbols, NEST_COMMON)
      const verbs = decorators.filter((call) => VERBS[call.name] !== undefined)
      if (verbs.length === 0) continue
      const guards = guardsOf(decorators, symbols, limits.middlewarePerRoute, classGuards)
      const inputs = capped(inputsOf(member, symbols), limits.middlewarePerRoute)
      for (const verb of verbs) {
        const paths = literalStrings(verb.args[0])
        if (prefixes === undefined || paths === undefined) {
          dropped += 1
          continue
        }
        // Counted before any path is built: a thousand prefixes by a thousand paths is refused.
        const count = prefixes.length * paths.length
        if (count > left) {
          dropped += count
          continue
        }
        left -= count
        for (const prefix of prefixes) {
          for (const path of paths) {
            // Measured before it is built: a long prefix by many paths would fill the memory.
            if (prefix.length + path.length + 2 > CODE_MAP_LIMITS.routePath) {
              dropped += 1
              continue
            }
            routes.push({
              method: VERBS[verb.name] as HttpMethod,
              path: joinNestPath([prefix, path]),
              handler: { controller: { local: declaration.name }, method: name },
              middleware: [],
              nest: true,
              guards,
              inputs,
              line: lineOf(member),
              start: member.start,
              end: member.end,
            })
          }
        }
      }
    }
  }
  return { routes, dropped }
}
