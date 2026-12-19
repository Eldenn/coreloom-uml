import {
  child,
  children,
  identifierName,
  is,
  lineOf,
  propertyName,
  type SyntaxNode,
  stringValue,
  unwrap,
} from './syntax.ts'

/**
 * What one file declares and imports, read from its syntax tree: the names the other readers
 * and the linking need (which class a file exports by default, which import a local name comes
 * from, which declaration encloses a call).
 */

/** An import of a local name: `imported` is `default`, `*` or the exported name. */
export type ImportBinding = { specifier: string; imported: string }

export type DeclarationKind = 'class' | 'method' | 'function' | 'variable'

export type Declaration = {
  /** `Name` for a class, function or variable, `Class.method` for a method. */
  name: string
  kind: DeclarationKind
  line: number
  start: number
  end: number
  node: SyntaxNode
}

export type FileSymbols = {
  /** Local name → where it is imported from (runtime imports only, never `import type`). */
  imports: Map<string, ImportBinding>
  /**
   * Local name → where a type-only import takes it from (`import type`, `import { type A }`):
   * what a parameter's annotation may name (`project: Project`), never a value.
   */
  typeImports: Map<string, ImportBinding>
  /** `export { A } from './a'`, `export { A as B } from './a'`: exported name → its source. */
  reexports: Map<string, ImportBinding>
  /** `export * from './a'`: the specifiers whose exports the file passes on, in order. */
  starExports: string[]
  /** `const ctrl = () => import('#app/x')`: local name → specifier. */
  lazyImports: Map<string, string>
  /** Top-level classes (with their methods), functions and variables, in source order. */
  declarations: Declaration[]
  /** `declarations` by name (the first of each name), for lookups in constant time. */
  declared: Map<string, Declaration>
  /** The names of the file's classes. */
  classes: Set<string>
  /** The name of the class the file exports by default, when it is a named class. */
  defaultClass: string | undefined
}

/** `() => import('x')` (or `async () => import('x')`): its specifier. */
export function lazyImportSpecifier(node: SyntaxNode | undefined): string | undefined {
  const fn = unwrap(node)
  if (!is(fn, 'ArrowFunctionExpression', 'FunctionExpression')) return undefined
  let body = child(fn, 'body')
  if (is(body, 'BlockStatement')) {
    const statements = children(body, 'body')
    const only = statements.length === 1 ? statements[0] : undefined
    body = is(only, 'ReturnStatement') ? child(only, 'argument') : undefined
  }
  const call = unwrap(body)
  if (!is(call, 'ImportExpression')) return undefined
  return stringValue(child(call, 'source'))
}

function readImport(
  statement: SyntaxNode,
  imports: Map<string, ImportBinding>,
  typeImports: Map<string, ImportBinding>,
) {
  const specifier = stringValue(child(statement, 'source'))
  if (specifier === undefined) return
  for (const specifierNode of children(statement, 'specifiers')) {
    const target =
      statement.importKind === 'type' || specifierNode.importKind === 'type' ? typeImports : imports
    const local = identifierName(child(specifierNode, 'local'))
    if (local === undefined) continue
    if (is(specifierNode, 'ImportDefaultSpecifier')) {
      target.set(local, { specifier, imported: 'default' })
    } else if (is(specifierNode, 'ImportNamespaceSpecifier')) {
      target.set(local, { specifier, imported: '*' })
    } else {
      const imported = propertyName(child(specifierNode, 'imported')) ?? local
      target.set(local, { specifier, imported })
    }
  }
}

/** `export { A, B as C } from './x'`: each exported name → the name it has in its source. */
function readReexports(statement: SyntaxNode, reexports: Map<string, ImportBinding>) {
  if (statement.exportKind === 'type') return
  const specifier = stringValue(child(statement, 'source'))
  if (specifier === undefined) return
  for (const specifierNode of children(statement, 'specifiers')) {
    if (specifierNode.exportKind === 'type') continue
    const local = propertyName(child(specifierNode, 'local'))
    const exported = propertyName(child(specifierNode, 'exported')) ?? local
    if (local !== undefined && exported !== undefined) {
      reexports.set(exported, { specifier, imported: local })
    }
  }
}

function addClass(node: SyntaxNode, declarations: Declaration[]): string | undefined {
  const name = identifierName(child(node, 'id'))
  if (name === undefined) return undefined
  declarations.push({
    name,
    kind: 'class',
    line: lineOf(node),
    start: node.start,
    end: node.end,
    node,
  })
  for (const member of children(child(node, 'body'), 'body')) {
    if (!is(member, 'MethodDefinition', 'TSAbstractMethodDefinition')) continue
    const method = propertyName(child(member, 'key'), member.computed === true)
    if (method === undefined || member.kind === 'constructor') continue
    declarations.push({
      name: `${name}.${method}`,
      kind: 'method',
      line: lineOf(member),
      start: member.start,
      end: member.end,
      node: member,
    })
  }
  return name
}

function addDeclaration(node: SyntaxNode, declarations: Declaration[]): string[] {
  if (is(node, 'ClassDeclaration')) {
    const name = addClass(node, declarations)
    return name === undefined ? [] : [name]
  }
  if (is(node, 'FunctionDeclaration', 'TSDeclareFunction')) {
    const name = identifierName(child(node, 'id'))
    if (name === undefined) return []
    declarations.push({
      name,
      kind: 'function',
      line: lineOf(node),
      start: node.start,
      end: node.end,
      node,
    })
    return [name]
  }
  if (is(node, 'TSEnumDeclaration')) {
    // An enum is a value with a name, like a variable: what `@IsEnum` and enum columns name.
    const name = identifierName(child(node, 'id'))
    if (name === undefined) return []
    declarations.push({
      name,
      kind: 'variable',
      line: lineOf(node),
      start: node.start,
      end: node.end,
      node,
    })
    return [name]
  }
  if (is(node, 'VariableDeclaration')) {
    const names: string[] = []
    for (const declarator of children(node, 'declarations')) {
      const name = identifierName(child(declarator, 'id'))
      if (name === undefined) continue
      const init = unwrap(child(declarator, 'init'))
      const kind = is(init, 'ArrowFunctionExpression', 'FunctionExpression')
        ? 'function'
        : 'variable'
      if (is(init, 'ClassExpression')) {
        declarations.push({
          name,
          kind: 'class',
          line: lineOf(node),
          start: node.start,
          end: node.end,
          node: init,
        })
      } else {
        // The whole statement is the span: `export const x = ...` reads as one.
        declarations.push({
          name,
          kind,
          line: lineOf(node),
          start: node.start,
          end: node.end,
          node: declarator,
        })
      }
      names.push(name)
    }
    return names
  }
  return []
}

export function readSymbols(program: SyntaxNode): FileSymbols {
  const imports = new Map<string, ImportBinding>()
  const typeImports = new Map<string, ImportBinding>()
  const reexports = new Map<string, ImportBinding>()
  const starExports: string[] = []
  const lazyImports = new Map<string, string>()
  const declarations: Declaration[] = []
  let defaultClass: string | undefined
  let defaultName: string | undefined
  for (const statement of children(program, 'body')) {
    if (is(statement, 'ImportDeclaration')) {
      readImport(statement, imports, typeImports)
      continue
    }
    if (is(statement, 'ExportAllDeclaration')) {
      const specifier = stringValue(child(statement, 'source'))
      // `export * as ns from` names a namespace, not the exports themselves.
      if (specifier !== undefined && !child(statement, 'exported')) starExports.push(specifier)
      continue
    }
    if (is(statement, 'ExportNamedDeclaration') && child(statement, 'source')) {
      readReexports(statement, reexports)
      continue
    }
    if (is(statement, 'ExportDefaultDeclaration')) {
      const declaration = child(statement, 'declaration')
      if (is(declaration, 'ClassDeclaration', 'ClassExpression')) {
        defaultClass = addClass(declaration, declarations)
      } else if (is(declaration, 'FunctionDeclaration')) {
        addDeclaration(declaration, declarations)
      } else defaultName = identifierName(declaration)
      continue
    }
    const declaration = is(statement, 'ExportNamedDeclaration')
      ? child(statement, 'declaration')
      : statement
    if (declaration === undefined) continue
    addDeclaration(declaration, declarations)
    if (is(declaration, 'VariableDeclaration')) {
      for (const declarator of children(declaration, 'declarations')) {
        const name = identifierName(child(declarator, 'id'))
        const specifier = lazyImportSpecifier(child(declarator, 'init'))
        if (name !== undefined && specifier !== undefined) lazyImports.set(name, specifier)
      }
    }
  }
  if (defaultClass === undefined && defaultName !== undefined) {
    const known = declarations.find((item) => item.name === defaultName && item.kind === 'class')
    if (known) defaultClass = known.name
  }
  const declared = new Map<string, Declaration>()
  const classes = new Set<string>()
  for (const item of declarations) {
    if (!declared.has(item.name)) declared.set(item.name, item)
    if (item.kind === 'class') classes.add(item.name)
  }
  return {
    imports,
    typeImports,
    reexports,
    starExports,
    lazyImports,
    declarations,
    declared,
    classes,
    defaultClass,
  }
}

/** The innermost declaration whose span holds `offset` (a method rather than its class). */
export function enclosingDeclaration(
  symbols: FileSymbols,
  offset: number,
): Declaration | undefined {
  let found: Declaration | undefined
  for (const declaration of symbols.declarations) {
    if (offset < declaration.start || offset >= declaration.end) continue
    if (!found || declaration.end - declaration.start < found.end - found.start) found = declaration
  }
  return found
}
