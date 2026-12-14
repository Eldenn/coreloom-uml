/**
 * The syntax tree the readers walk: ESTree (https://github.com/estree/estree) with the
 * TypeScript nodes of typescript-estree (`TSAsExpression`...). Readers see only this shape,
 * never a parser's own types, so that the parser (`parse.ts`) can be swapped for any parser that
 * writes ESTree by changing that one file.
 */

export type SyntaxNode = {
  type: string
  /** Offsets of the node in the file's text (UTF-16 code units, as JavaScript strings index). */
  start: number
  end: number
  loc: { start: { line: number } }
  [key: string]: unknown
}

const NOT_CHILDREN = new Set([
  'type',
  'start',
  'end',
  'loc',
  'range',
  'extra',
  'leadingComments',
  'trailingComments',
  'innerComments',
  'comments',
  'errors',
  'tokens',
])

export function isNode(value: unknown): value is SyntaxNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string' &&
    typeof (value as { start?: unknown }).start === 'number'
  )
}

/** The node under `key`, when it is one (optionally of `type`). */
export function child(node: SyntaxNode | undefined, key: string, type?: string) {
  const value = node?.[key]
  if (!isNode(value)) return undefined
  return type === undefined || value.type === type ? value : undefined
}

/** The nodes of the list under `key` (holes and non-nodes left out). */
export function children(node: SyntaxNode | undefined, key: string): SyntaxNode[] {
  const value = node?.[key]
  return Array.isArray(value) ? value.filter(isNode) : []
}

declare const checked: unique symbol
/**
 * A node whose `type` was checked. The brand keeps `!is(node, 'X')` from narrowing `node` down to
 * `undefined`: a node of another type is still a node.
 */
export type CheckedNode = SyntaxNode & { readonly [checked]: true }

export function is(node: SyntaxNode | undefined, ...types: string[]): node is CheckedNode {
  return node !== undefined && types.includes(node.type)
}

/** The name of an identifier (or a private name), else undefined. */
export function identifierName(node: SyntaxNode | undefined): string | undefined {
  if (!is(node, 'Identifier', 'PrivateIdentifier')) return undefined
  return typeof node.name === 'string' ? node.name : undefined
}

/** `x as T`, `x satisfies T`, `x!`, `(x)`, `await x`: the `x` they wrap. */
export function unwrap(node: SyntaxNode | undefined): SyntaxNode | undefined {
  let current = node
  for (let hops = 0; current && hops < 16; hops += 1) {
    if (is(current, 'TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression')) {
      current = child(current, 'expression')
    } else if (is(current, 'ParenthesizedExpression', 'ChainExpression')) {
      current = child(current, 'expression')
    } else if (is(current, 'AwaitExpression')) {
      current = child(current, 'argument')
    } else return current
  }
  return current
}

/**
 * The text of a string literal, or of a template literal without expressions; undefined for
 * anything computed.
 */
export function stringValue(node: SyntaxNode | undefined): string | undefined {
  const value = unwrap(node)
  if (is(value, 'Literal') && typeof value.value === 'string') return value.value
  if (is(value, 'TemplateLiteral') && children(value, 'expressions').length === 0) {
    const quasi = children(value, 'quasis')[0]
    const cooked = (quasi?.value as { cooked?: unknown } | undefined)?.cooked
    return typeof cooked === 'string' ? cooked : undefined
  }
  return undefined
}

/** The leading static text of a template literal (`https://api.x.com/${id}`), or a string's. */
export function staticPrefix(node: SyntaxNode | undefined): string | undefined {
  const value = unwrap(node)
  const whole = stringValue(value)
  if (whole !== undefined) return whole
  if (!is(value, 'TemplateLiteral')) return undefined
  const cooked = (children(value, 'quasis')[0]?.value as { cooked?: unknown } | undefined)?.cooked
  return typeof cooked === 'string' ? cooked : undefined
}

/** The name of a property key: `a`, `'a'`, never a computed one. */
export function propertyName(node: SyntaxNode | undefined, computed = false): string | undefined {
  if (computed) return stringValue(node)
  return identifierName(node) ?? stringValue(node)
}

/** `a.b.c` as `['a', 'b', 'c']`; undefined when a part is computed or not a name. */
export function memberPath(node: SyntaxNode | undefined): string[] | undefined {
  const parts: string[] = []
  let current = unwrap(node)
  for (let hops = 0; current && hops < 32; hops += 1) {
    if (is(current, 'Identifier')) {
      const name = identifierName(current)
      return name === undefined ? undefined : [name, ...parts]
    }
    if (is(current, 'ThisExpression')) return ['this', ...parts]
    if (!is(current, 'MemberExpression')) return undefined
    const name = propertyName(child(current, 'property'), current.computed === true)
    if (name === undefined) return undefined
    parts.unshift(name)
    current = unwrap(child(current, 'object'))
  }
  return undefined
}

/** Nodes `walk` visits between two looks at the clock. */
const NODES_PER_CLOCK_CHECK = 1024

/** How far a walk goes: a depth, and the epoch milliseconds past which it stops. */
export type WalkBounds = { readonly depth: number; readonly deadline: number }

/**
 * Every node under `root` (itself included), depth first and in source order, each with its
 * ancestors, without recursion: a hostile file nests as deep as it likes. Nodes deeper than the
 * bounds' depth are not visited, `visit` answering `false` skips a node's children, and the walk
 * stops once past the bounds' deadline (`expired`, checked every `NODES_PER_CLOCK_CHECK` nodes).
 */
export function walk(
  root: SyntaxNode,
  bounds: number | WalkBounds,
  visit: (node: SyntaxNode, ancestors: readonly SyntaxNode[]) => boolean | undefined,
): { truncated: boolean; expired: boolean } {
  const maxDepth = typeof bounds === 'number' ? bounds : bounds.depth
  const deadline = typeof bounds === 'number' ? Number.POSITIVE_INFINITY : bounds.deadline
  const ancestors: SyntaxNode[] = []
  const stack: { node: SyntaxNode; depth: number }[] = [{ node: root, depth: 0 }]
  let truncated = false
  let visited = 0
  while (stack.length > 0) {
    visited += 1
    if (visited % NODES_PER_CLOCK_CHECK === 0 && Date.now() > deadline) {
      return { truncated, expired: true }
    }
    const { node, depth } = stack.pop() as { node: SyntaxNode; depth: number }
    ancestors.length = depth
    if (visit(node, ancestors) === false) continue
    if (depth + 1 > maxDepth) {
      truncated = true
      continue
    }
    ancestors.push(node)
    const kids: SyntaxNode[] = []
    for (const [key, value] of Object.entries(node)) {
      if (NOT_CHILDREN.has(key)) continue
      if (Array.isArray(value)) {
        for (const item of value) if (isNode(item)) kids.push(item)
      } else if (isNode(value)) kids.push(value)
    }
    kids.sort((a, b) => a.start - b.start)
    for (let index = kids.length - 1; index >= 0; index -= 1) {
      stack.push({ node: kids[index] as SyntaxNode, depth: depth + 1 })
    }
  }
  return { truncated, expired: false }
}

/** The 1-based line a node starts on. */
export function lineOf(node: SyntaxNode): number {
  return node.loc.start.line
}
