import type { SymbolRef } from './facts.ts'
import type { FileSymbols } from './symbols.ts'
import {
  child,
  children,
  identifierName,
  is,
  propertyName,
  type SyntaxNode,
  stringValue,
  unwrap,
} from './syntax.ts'

/**
 * Decorators (`@Get(':id')`, `@Entity()`, `@IsString()`) as the readers of NestJS, TypeORM and
 * class-validator see them: by the name their package exports them under, so an alias
 * (`import { Get as Read }`) or a namespace (`import * as common`, `@common.Get()`) still reads,
 * and a decorator of the same name from another package does not.
 */

export type DecoratorCall = {
  /** The name the package exports it under. */
  name: string
  /** Its arguments; none for a decorator that is not called (`@Injectable`). */
  args: SyntaxNode[]
}

/** Whether a specifier is one of `packages` or a subpath of one. */
export function fromPackage(specifier: string, packages: readonly string[]): boolean {
  return packages.some((name) => specifier === name || specifier.startsWith(`${name}/`))
}

/** The decorators of `node` (a class, a member, a parameter) imported from one of `packages`. */
export function decoratorsFrom(
  node: SyntaxNode | undefined,
  symbols: FileSymbols,
  packages: readonly string[],
): DecoratorCall[] {
  const found: DecoratorCall[] = []
  for (const decorator of children(node, 'decorators')) {
    let expression = unwrap(child(decorator, 'expression'))
    let args: SyntaxNode[] = []
    if (is(expression, 'CallExpression')) {
      args = children(expression, 'arguments')
      expression = unwrap(child(expression, 'callee'))
    }
    const name = importedName(expression, symbols, packages)
    if (name !== undefined) found.push({ name, args })
  }
  return found
}

/** The exported name an expression stands for when it is imported from one of `packages`. */
export function importedName(
  node: SyntaxNode | undefined,
  symbols: FileSymbols,
  packages: readonly string[],
): string | undefined {
  const value = unwrap(node)
  const local = identifierName(value)
  if (local !== undefined) {
    const binding = symbols.imports.get(local)
    if (!binding || binding.imported === '*' || binding.imported === 'default') return undefined
    return fromPackage(binding.specifier, packages) ? binding.imported : undefined
  }
  if (!is(value, 'MemberExpression') || value.computed === true) return undefined
  const namespace = identifierName(unwrap(child(value, 'object')))
  const binding = namespace === undefined ? undefined : symbols.imports.get(namespace)
  if (binding?.imported !== '*' || !fromPackage(binding.specifier, packages)) return undefined
  return propertyName(child(value, 'property'))
}

/**
 * The literal strings an argument holds: `'a'` as `['a']`, `['a', 'b']` as both, nothing for an
 * argument left out (`fallback`), and undefined when one of them is computed: a path or a name
 * built at run time is not guessed.
 */
export function literalStrings(
  node: SyntaxNode | undefined,
  fallback: string[] = [''],
): string[] | undefined {
  const value = unwrap(node)
  if (value === undefined) return fallback
  const single = stringValue(value)
  if (single !== undefined) return [single]
  if (!is(value, 'ArrayExpression')) return undefined
  const strings: string[] = []
  for (const element of children(value, 'elements')) {
    const text = stringValue(element)
    if (text === undefined) return undefined
    strings.push(text)
  }
  return strings
}

/** The property `name` of an object literal (`{ path: 'x' }`), never a computed or spread one. */
export function objectProperty(node: SyntaxNode | undefined, name: string): SyntaxNode | undefined {
  const value = unwrap(node)
  if (!is(value, 'ObjectExpression')) return undefined
  for (const property of children(value, 'properties')) {
    if (!is(property, 'Property') || property.computed === true) continue
    if (propertyName(child(property, 'key')) === name) return child(property, 'value')
  }
  return undefined
}

/** What an identifier names: an import, or a declaration of the file (a class, an enum...). */
export function symbolRef(
  node: SyntaxNode | undefined,
  symbols: FileSymbols,
): SymbolRef | undefined {
  const name = identifierName(unwrap(node))
  if (name === undefined) return undefined
  const imported = symbols.imports.get(name)
  if (imported !== undefined) return imported.imported === '*' ? undefined : imported
  return symbols.declarations.some((item) => item.name === name) ? { local: name } : undefined
}

/** The class a parameter or a property is typed with: `dto: CreateDto`, `items: ItemDto[]`. */
export function annotatedClass(
  node: SyntaxNode | undefined,
  symbols: FileSymbols,
): SymbolRef | undefined {
  let type = child(child(node, 'typeAnnotation'), 'typeAnnotation')
  if (is(type, 'TSArrayType')) type = child(type, 'elementType')
  if (!is(type, 'TSTypeReference')) return undefined
  return symbolRef(child(type, 'typeName'), symbols)
}
