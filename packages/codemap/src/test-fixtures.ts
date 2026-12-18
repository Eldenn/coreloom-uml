import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

import {
  appKey,
  type CodeMap,
  type CodeNode,
  domainKey,
  parseCodeMap,
  routeKey,
} from './code-map.ts'
import { importGraphify } from './graphify.ts'

/** A graphify `graph.json` from `fixtures/`, parsed. Tests only. */
export function readGraph(name: 'adonis' | 'frameworks'): unknown {
  return JSON.parse(
    readFileSync(new URL(`../fixtures/${name}-graph.json`, import.meta.url), 'utf8'),
  )
}

/** The fixture imported into a code map. Tests only. */
export function fixtureMap(name: 'adonis' | 'frameworks'): CodeMap {
  const result = importGraphify(readGraph(name))
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return result.map
}

/** The version 2 map of this repository (see `fixtures/README.md`). Tests only. */
export function coreloomMap(): CodeMap {
  const bytes = readFileSync(new URL('../fixtures/coreloom-uml-map.json.gz', import.meta.url))
  const result = parseCodeMap(JSON.parse(gunzipSync(bytes).toString('utf8')))
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return result.map
}

/**
 * A version 2 map of about `nodeCount` nodes: one application of 50 domains, files of nine
 * functions that each call the same function of the file before, a route served by every tenth
 * file. Tests only.
 */
export function syntheticMap(nodeCount: number): CodeMap {
  const domains = 50
  const app = appKey('apps/api')
  const nodes: CodeNode[] = [{ key: app, name: 'api', path: 'apps/api', kind: 'app' }]
  const edges: CodeMap['edges'] = []
  const contains = (from: string, to: string) =>
    edges.push({ from, to, kind: 'contains', confidence: 'extracted' })
  const folder = (file: number) => `apps/api/app/d${file % domains}`
  for (let domain = 0; domain < domains; domain += 1) {
    nodes.push({
      key: domainKey(folder(domain)),
      name: `d${domain}`,
      path: folder(domain),
      kind: 'domain',
    })
    contains(app, domainKey(folder(domain)))
  }
  const files = Math.floor((nodeCount - nodes.length) / 10.1)
  for (let file = 0; file < files; file += 1) {
    const path = `${folder(file)}/services/f${file}.ts`
    nodes.push({ key: path, name: `f${file}.ts`, path, kind: 'file' })
    contains(domainKey(folder(file)), path)
    for (let symbol = 0; symbol < 9; symbol += 1) {
      const key = `${path}#fn${symbol}`
      nodes.push({ key, name: `fn${symbol}`, path, line: symbol + 1, kind: 'function' })
      contains(path, key)
      if (file === 0) continue
      const callee = `${folder(file - 1)}/services/f${file - 1}.ts#fn${symbol}`
      edges.push({ from: key, to: callee, kind: 'calls', confidence: 'extracted' })
    }
    if (file % 10 !== 0) continue
    const route = routeKey('GET', `/r${file}`, 'apps/api')
    const routePath = `/r${file}`
    nodes.push({
      key: route,
      name: `GET ${routePath}`,
      path: 'apps/api/start/routes.ts',
      line: file + 1,
      kind: 'route',
      route: { method: 'GET', path: routePath },
    })
    edges.push({ from: `${path}#fn0`, to: route, kind: 'serves', confidence: 'extracted' })
  }
  return {
    header: {
      version: 2,
      extractor: { name: 'synthetic', version: '1' },
      nodeCount: nodes.length,
      edgeCount: edges.length,
    },
    nodes,
    edges,
  }
}
