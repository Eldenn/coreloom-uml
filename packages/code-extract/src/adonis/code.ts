import type { SymbolRef, Usage, UsageFact } from '../facts.ts'
import { serviceOf, urlHost } from '../services.ts'
import { enclosingDeclaration, type FileSymbols } from '../symbols.ts'
import {
  child,
  children,
  identifierName,
  is,
  memberPath,
  type SyntaxNode,
  staticPrefix,
  unwrap,
  type WalkBounds,
  walk,
} from '../syntax.ts'
import { controllerRef } from './routes.ts'

/**
 * What the code of a file does that a map shows, call by call: VineJS validators it declares
 * (`vine.create`, and the deprecated `vine.compile`), the validators it applies
 * (`request.validateUsing(x)`, `x.validate(...)`), the jobs it queues (`SomeJob.dispatch(...)`,
 * `@nemoventures/adonis-jobs`) and the outside services it calls (`services.ts`, and `fetch`
 * to a literal URL). Each use is attributed to the declaration it is written in.
 */

const VINE_BUILDERS = new Set(['create', 'compile'])

/** The names of the file's top-level `const x = vine.create(...)`. */
export function readValidators(symbols: FileSymbols): string[] {
  const vine = [...symbols.imports].find(([, binding]) => binding.specifier === '@vinejs/vine')?.[0]
  if (vine === undefined) return []
  const names: string[] = []
  for (const declaration of symbols.declarations) {
    if (declaration.kind !== 'variable') continue
    const init = unwrap(child(declaration.node, 'init'))
    if (!is(init, 'CallExpression')) continue
    const path = memberPath(child(init, 'callee'))
    if (path?.length === 2 && path[0] === vine && VINE_BUILDERS.has(path[1] as string)) {
      names.push(declaration.name)
    }
  }
  return names
}

/** The root name of a callee: `drive` in `drive.use('s3').put(...)`, `Sandbox` in `new Sandbox()`. */
function calleeRoot(node: SyntaxNode | undefined): string | undefined {
  let current = unwrap(node)
  for (let hops = 0; current && hops < 32; hops += 1) {
    if (is(current, 'Identifier')) return identifierName(current)
    if (is(current, 'MemberExpression')) current = unwrap(child(current, 'object'))
    else if (is(current, 'CallExpression')) current = unwrap(child(current, 'callee'))
    else return undefined
  }
  return undefined
}

export function readUsages(
  program: SyntaxNode,
  symbols: FileSymbols,
  bounds: WalkBounds,
): UsageFact[] {
  const usages: UsageFact[] = []
  const seen = new Set<string>()
  const add = (node: SyntaxNode, usage: Usage) => {
    const fact: UsageFact = { ...usage, from: enclosingDeclaration(symbols, node.start)?.name }
    const key = JSON.stringify(fact)
    if (seen.has(key)) return
    seen.add(key)
    usages.push(fact)
  }
  const services = new Map<string, string>()
  for (const [local, binding] of symbols.imports) {
    const service = serviceOf(binding.specifier)
    if (service !== undefined) services.set(local, service)
  }
  walk(program, bounds, (node) => {
    if (!is(node, 'CallExpression', 'NewExpression')) return undefined
    const callee = unwrap(child(node, 'callee'))
    const args = children(node, 'arguments')
    const root = calleeRoot(callee)
    const service = root === undefined ? undefined : services.get(root)
    if (service !== undefined) add(node, { kind: 'call', external: service })
    if (node.type === 'NewExpression') return undefined
    if (identifierName(callee) === 'fetch') {
      const prefix = staticPrefix(args[0])
      const host = prefix === undefined ? undefined : urlHost(prefix)
      if (host !== undefined) add(node, { kind: 'call', external: host })
      return undefined
    }
    const path = memberPath(callee)
    const method = path?.at(-1)
    if (!path || method === undefined) return undefined
    if (path.length === 2 && (method === 'dispatch' || method === 'dispatchMany')) {
      const target: SymbolRef | undefined = controllerRef(child(callee, 'object'), symbols)
      if (target) add(node, { kind: 'dispatch', target })
    } else if (method === 'validateUsing') {
      const target = controllerRef(args[0], symbols)
      if (target) add(node, { kind: 'validate', target })
    } else if (path.length === 2 && method === 'validate') {
      const target = controllerRef(child(callee, 'object'), symbols)
      if (target) add(node, { kind: 'validate', target })
    }
    return undefined
  })
  return usages
}
