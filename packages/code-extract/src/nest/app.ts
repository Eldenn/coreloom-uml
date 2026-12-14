import {
  decoratorsFrom,
  importedName,
  literalStrings,
  objectProperty,
  symbolRef,
} from '../decorators.ts'
import type { NestFacts, SymbolRef, UsageFact } from '../facts.ts'
import { EXTRACT_LIMITS, type ExtractLimits } from '../limits.ts'
import { enclosingDeclaration, type FileSymbols } from '../symbols.ts'
import {
  child,
  children,
  identifierName,
  is,
  memberPath,
  type SyntaxNode,
  stringValue,
  unwrap,
  type WalkBounds,
  walk,
} from '../syntax.ts'
import { NEST_COMMON } from './routes.ts'

/**
 * What a NestJS application declares beside its routes: its global prefix
 * (`app.setGlobalPrefix('api')`, a literal only), its global guards (`{ provide: APP_GUARD,
 * useClass: X }` providers and `app.useGlobalGuards(new X())`), its modules (`@Module` classes,
 * whose folders are its domains), and its queues (`@nestjs/bull` and `@nestjs/bullmq`): the
 * processors (`@Processor('name')`) and the jobs added to a queue its class injects
 * (`@InjectQueue('name') private queue: Queue`, then `this.queue.add(...)`).
 */

const NEST_CORE = ['@nestjs/core'] as const
const QUEUE_PACKAGES = ['@nestjs/bull', '@nestjs/bullmq'] as const
const ADD_METHODS = new Set(['add', 'addBulk'])

/** The queue name of `@Processor('name')`, `@Processor({ name })`, `@InjectQueue('name')`. */
function queueName(argument: SyntaxNode | undefined): string | undefined {
  const name = is(argument, 'ObjectExpression')
    ? stringValue(objectProperty(argument, 'name'))
    : stringValue(argument)
  return name !== undefined && name.length > 0 ? name : undefined
}

/** `this.<property>` names: constructor parameters that inject a queue, by property. */
function injectedQueues(symbols: FileSymbols): Map<string, string> {
  const queues = new Map<string, string>()
  for (const declaration of symbols.declarations) {
    if (declaration.kind !== 'class') continue
    for (const member of children(child(declaration.node, 'body'), 'body')) {
      if (!is(member, 'MethodDefinition') || member.kind !== 'constructor') continue
      for (const param of children(child(member, 'value'), 'params')) {
        if (!is(param, 'TSParameterProperty')) continue
        const inject = decoratorsFrom(param, symbols, QUEUE_PACKAGES).find(
          (call) => call.name === 'InjectQueue',
        )
        const property = identifierName(child(param, 'parameter'))
        const queue = queueName(inject?.args[0])
        if (property !== undefined && queue !== undefined) queues.set(property, queue)
      }
    }
  }
  return queues
}

export function readNestApp(
  program: SyntaxNode,
  symbols: FileSymbols,
  bounds: WalkBounds,
  limits: ExtractLimits = EXTRACT_LIMITS,
): { facts: Omit<NestFacts, 'enumRefs'>; enqueues: UsageFact[] } {
  const modules: string[] = []
  const processors: NestFacts['processors'] = []
  for (const declaration of symbols.declarations) {
    if (declaration.kind !== 'class' || declaration.name.length > limits.identifierLength) continue
    const nest = decoratorsFrom(declaration.node, symbols, NEST_COMMON)
    if (nest.some((call) => call.name === 'Module')) modules.push(declaration.name)
    const processor = decoratorsFrom(declaration.node, symbols, QUEUE_PACKAGES).find(
      (call) => call.name === 'Processor',
    )
    const queue = processor && queueName(processor.args[0])
    if (queue !== undefined) processors.push({ className: declaration.name, queue })
  }

  let globalPrefix: string | undefined
  const globalGuards: SymbolRef[] = []
  const addGuard = (ref: SymbolRef | undefined) => {
    if (ref && globalGuards.length < limits.middlewarePerRoute) globalGuards.push(ref)
  }
  const queues = injectedQueues(symbols)
  const enqueues: UsageFact[] = []
  const seen = new Set<string>()
  walk(program, bounds, (node) => {
    if (is(node, 'ObjectExpression')) {
      const provide = objectProperty(node, 'provide')
      if (provide && importedName(provide, symbols, NEST_CORE) === 'APP_GUARD') {
        addGuard(symbolRef(objectProperty(node, 'useClass'), symbols))
      }
      return undefined
    }
    if (!is(node, 'CallExpression')) return undefined
    const path = memberPath(child(node, 'callee'))
    const method = path?.at(-1)
    const args = children(node, 'arguments')
    if (method === 'setGlobalPrefix' && globalPrefix === undefined) {
      globalPrefix = literalStrings(args[0], [])?.[0]
    } else if (method === 'useGlobalGuards') {
      for (const argument of args) {
        const value = unwrap(argument)
        addGuard(symbolRef(is(value, 'NewExpression') ? child(value, 'callee') : value, symbols))
      }
    } else if (path?.length === 3 && path[0] === 'this' && ADD_METHODS.has(method as string)) {
      const queue = queues.get(path[1] as string)
      if (queue === undefined) return undefined
      const from = enclosingDeclaration(symbols, node.start)?.name
      const id = `${from}\u0000${queue}`
      if (seen.has(id)) return undefined
      seen.add(id)
      enqueues.push({ kind: 'enqueue', queue, from })
    }
    return undefined
  })
  return { facts: { globalPrefix, globalGuards, modules, processors }, enqueues }
}
