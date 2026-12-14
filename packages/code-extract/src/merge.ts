import {
  CODE_MAP_VERSION,
  type CodeConfidence,
  type CodeEdge,
  type CodeEdgeKind,
  type CodeMap,
  type CodeNode,
  type CodeNodeKind,
  cleanName,
  edgeEndsProblem,
} from '@coreloom-uml/codemap'
import { compare } from './compare.ts'
import type { DeclarationKind } from './symbols.ts'

/**
 * Builds the merged map: graphify's map (from `importGraphify`) as the base, with the facts of
 * the readers added. Code the readers name is matched to graphify's node of the same path and
 * name (its key kept, so links stored on it hold), and added when graphify has none.
 */
export class MapBuilder {
  private readonly nodes = new Map<string, CodeNode>()
  private readonly edges = new Map<string, CodeEdge>()
  /** `path\0name` → keys of graphify's symbols of that name in that file. */
  private readonly symbolsByName = new Map<string, string[]>()

  constructor(base: CodeMap) {
    for (const node of base.nodes) {
      const copy = { ...node }
      this.nodes.set(node.key, copy)
      if (node.path !== undefined && node.kind !== 'file' && node.kind !== 'module') {
        const id = `${node.path}\u0000${node.name}`
        this.symbolsByName.set(id, [...(this.symbolsByName.get(id) ?? []), node.key])
      }
    }
    for (const edge of base.edges) this.edges.set(edgeId(edge), { ...edge })
  }

  get(key: string): CodeNode | undefined {
    return this.nodes.get(key)
  }

  /** Adds a node unless one holds its key already; answers the key. */
  add(node: CodeNode): string {
    if (!this.nodes.has(node.key)) this.nodes.set(node.key, node)
    return node.key
  }

  /** The key of a file's node, added when graphify had none. */
  file(path: string): string {
    const known = this.nodes.get(path)
    if (known) return known.key
    return this.add({
      key: path,
      name: cleanName(path.slice(path.lastIndexOf('/') + 1)),
      kind: 'file',
      path,
    })
  }

  /**
   * The key of a declaration's node (`Class.method` for a method), graphify's when it has one of
   * that name in that file (on that line when it has several), else a new node, held by its file
   * (a method by its class).
   */
  symbol(path: string, declaration: { name: string; kind: DeclarationKind; line: number }): string {
    const keys = this.symbolsByName.get(`${path}\u0000${cleanName(declaration.name)}`) ?? []
    const onLine = keys.find((key) => this.nodes.get(key)?.line === declaration.line)
    const found = onLine ?? keys[0]
    if (found !== undefined) return found
    const name = cleanName(declaration.name)
    let key = `${path}#${name}`
    if (this.nodes.has(key)) key = `${key}@L${declaration.line}`
    if (this.nodes.has(key)) return key
    this.add({ key, name, kind: declaration.kind, path, line: declaration.line })
    const dot = declaration.kind === 'method' ? declaration.name.indexOf('.') : -1
    const owner =
      dot > 0
        ? this.symbol(path, {
            name: declaration.name.slice(0, dot),
            kind: 'class',
            line: declaration.line,
          })
        : this.file(path)
    this.edge(owner, key, 'contains', 'extracted')
    this.symbolsByName.set(`${path}\u0000${name}`, [key])
    return key
  }

  /** Gives a node of version 1's code kinds the kind a reader knows it has (`validator`...). */
  setKind(key: string, kind: CodeNodeKind) {
    const node = this.nodes.get(key)
    if (node) node.kind = kind
  }

  edge(from: string, to: string, kind: CodeEdgeKind, confidence: CodeConfidence) {
    if (from === to || !this.nodes.has(from) || !this.nodes.has(to)) return
    const id = edgeId({ from, to, kind })
    const known = this.edges.get(id)
    if (known) {
      if (confidence === 'extracted') known.confidence = 'extracted'
      return
    }
    this.edges.set(id, { from, to, kind, confidence })
  }

  allNodes(): IterableIterator<CodeNode> {
    return this.nodes.values()
  }

  /**
   * The map, with the edges version 2 refuses left out (counted in `dropped`): a reader may
   * have given a node a kind (`guard`, `validator`) that no longer fits an edge graphify gave it.
   */
  build(header: Omit<CodeMap['header'], 'version' | 'nodeCount' | 'edgeCount'>): {
    map: CodeMap
    dropped: number
  } {
    const nodes = [...this.nodes.values()].sort((a, b) => compare(a.key, b.key))
    const kept = [...this.edges.values()].filter((edge) => {
      const from = this.nodes.get(edge.from)
      const to = this.nodes.get(edge.to)
      return from && to && edgeEndsProblem(edge.kind, from.kind, to.kind) === undefined
    })
    const edges = kept.sort(
      (a, b) => compare(a.from, b.from) || compare(a.to, b.to) || compare(a.kind, b.kind),
    )
    return {
      map: {
        header: {
          ...header,
          version: CODE_MAP_VERSION,
          nodeCount: nodes.length,
          edgeCount: edges.length,
        },
        nodes,
        edges,
      },
      dropped: this.edges.size - edges.length,
    }
  }
}

function edgeId(edge: { from: string; to: string; kind: string }): string {
  return `${edge.from}\u0000${edge.to}\u0000${edge.kind}`
}
