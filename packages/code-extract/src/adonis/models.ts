import type { ModelFact, RelationKind } from '../facts.ts'
import { EXTRACT_LIMITS, type ExtractLimits } from '../limits.ts'
import type { FileSymbols } from '../symbols.ts'
import {
  child,
  children,
  identifierName,
  is,
  memberPath,
  propertyName,
  type SyntaxNode,
  stringValue,
  unwrap,
} from '../syntax.ts'
import { controllerRef } from './routes.ts'

/**
 * Lucid models: classes extending `BaseModel` (or `compose(BaseModel, ...)`), their table
 * (`static table`, else Lucid's default name, `lucidTableName`) and their relations
 * (`@hasMany(() => Post)`...), the related model named by what the arrow returns.
 */

const RELATIONS = new Set<string>([
  'hasOne',
  'hasMany',
  'belongsTo',
  'manyToMany',
  'hasManyThrough',
])

function extendsBaseModel(superClass: SyntaxNode | undefined, symbols: FileSymbols): boolean {
  const value = unwrap(superClass)
  const name = identifierName(value)
  if (name === 'BaseModel') return true
  // `class User extends UserSchema`, the generated schema's class (`#database/schema`).
  const binding = name === undefined ? undefined : symbols.imports.get(name)
  if (binding && /(?:^|\/)database\/schema(?:\.[jt]s)?$/.test(binding.specifier)) return true
  if (is(value, 'CallExpression') && identifierName(unwrap(child(value, 'callee'))) === 'compose') {
    return children(value, 'arguments').some((arg) => identifierName(unwrap(arg)) === 'BaseModel')
  }
  return false
}

/** `() => User`, or each of `[() => A, () => B]` (a `hasManyThrough`): the classes named. */
function relatedClasses(node: SyntaxNode | undefined): SyntaxNode[] {
  const value = unwrap(node)
  if (is(value, 'ArrayExpression')) return children(value, 'elements').flatMap(relatedClasses)
  if (!is(value, 'ArrowFunctionExpression', 'FunctionExpression')) return []
  const body = unwrap(child(value, 'body'))
  return body ? [body] : []
}

/** The decorator's name and arguments: `hasMany(() => X)` as `hasMany`, `column.dateTime(...)`. */
function decoratorCall(decorator: SyntaxNode): { name: string; args: SyntaxNode[] } | undefined {
  const expression = unwrap(child(decorator, 'expression'))
  if (!is(expression, 'CallExpression')) return undefined
  const path = memberPath(child(expression, 'callee'))
  if (!path) return undefined
  return { name: path.join('.'), args: children(expression, 'arguments') }
}

/** The models of a file; a class whose name is longer than `identifierLength` is left out. */
export function readModels(
  symbols: FileSymbols,
  limits: ExtractLimits = EXTRACT_LIMITS,
): ModelFact[] {
  const models: ModelFact[] = []
  for (const declaration of symbols.declarations) {
    if (declaration.kind !== 'class') continue
    if (declaration.name.length > limits.identifierLength) continue
    const node = declaration.node
    if (!is(node, 'ClassDeclaration', 'ClassExpression')) continue
    let table: string | undefined
    let isModel = extendsBaseModel(child(node, 'superClass'), symbols)
    const relations: ModelFact['relations'] = []
    for (const member of children(child(node, 'body'), 'body')) {
      if (!is(member, 'PropertyDefinition')) continue
      const name = propertyName(child(member, 'key'), member.computed === true)
      if (member.static === true && name === 'table') table = stringValue(child(member, 'value'))
      for (const decorator of children(member, 'decorators')) {
        const call = decoratorCall(decorator)
        if (!call) continue
        if (call.name === 'column' || call.name.startsWith('column.')) isModel = true
        if (!RELATIONS.has(call.name)) continue
        isModel = true
        for (const related of relatedClasses(call.args[0])) {
          const target = controllerRef(related, symbols)
          if (target) relations.push({ kind: call.name as RelationKind, target })
        }
      }
    }
    if (isModel) models.push({ className: declaration.name, table, relations })
  }
  return models
}

/**
 * Lucid's generated schema (`database/schema.ts`, rewritten by `migration:run`): one
 * `<Model>Schema` class per table, which models may extend. Its classes are not models (the
 * tables come from the migrations), and a class extending one is (`extendsBaseModel`).
 */
export function isGeneratedSchema(path: string): boolean {
  return /(?:^|\/)database\/schema\.ts$/.test(path)
}

/**
 * Lucid's default table name for a model class (`SnakeCaseNamingStrategy`): the class name in
 * snake case, its last word in the plural (`CodeMap` → `code_maps`, `Category` → `categories`).
 * Undefined for a name longer than `identifierLength`, before any pattern runs on it (the second
 * one is quadratic on a long run of capitals).
 */
export function lucidTableName(
  className: string,
  limits: ExtractLimits = EXTRACT_LIMITS,
): string | undefined {
  if (className.length > limits.identifierLength) return undefined
  const snake = className
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
  if (/[^aeiou]y$/.test(snake)) return `${snake.slice(0, -1)}ies`
  if (/(?:s|x|z|ch|sh)$/.test(snake)) return `${snake}es`
  return `${snake}s`
}
