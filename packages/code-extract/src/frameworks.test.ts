import { join } from 'node:path'
import { type CodeMap, parseCodeMap } from '@coreloom-uml/codemap'
import { describe, expect, it } from 'vitest'
import { extractCodeMap } from './extract.ts'
import { frameworksOf } from './frameworks.ts'

/**
 * Which reader runs where: a repository of a framework no reader knows (Express) gets the
 * generic level only.
 */

const FIXTURES = join(import.meta.dirname, '..', 'fixtures')

async function mapOf(folder: string) {
  const result = await extractCodeMap(join(FIXTURES, folder))
  if (!result.ok) throw new Error(result.problems.join('\n'))
  expect(parseCodeMap(result.map).ok).toBe(true)
  return result
}

function keysOf(map: CodeMap, kind: string): string[] {
  return map.nodes
    .filter((node) => node.kind === kind)
    .map((node) => node.key)
    .sort()
}

function edgesOf(map: CodeMap, kind: string): string[] {
  return map.edges
    .filter((edge) => edge.kind === kind)
    .map((edge) => `${edge.from} -> ${edge.to}`)
    .sort()
}

describe('frameworks', () => {
  it('are read from the dependencies a manifest declares', () => {
    expect([
      ...frameworksOf({ dependencies: { '@nestjs/core': '11.0.0', typeorm: '0.3.0' } }),
    ]).toEqual(['nestjs', 'typeorm'])
    expect([...frameworksOf({ devDependencies: { prisma: '6.0.0' } })]).toEqual(['prisma'])
    expect([...frameworksOf({ dependencies: { express: '5.0.0' } })]).toEqual([])
    expect([...frameworksOf(null)]).toEqual([])
  })
})

describe('a repository whose framework no reader knows', () => {
  it('gets the generic level only, without an error', async () => {
    const { map, stats } = await mapOf('express')
    expect(stats.unparsed).toEqual({ syntax: 0, depth: 0 })
    const kinds = new Set(map.nodes.map((node) => node.kind))
    for (const kind of ['route', 'table', 'column', 'validator', 'guard', 'domain']) {
      expect(kinds.has(kind as never), kind).toBe(false)
    }
    expect(keysOf(map, 'app')).toEqual(['app:.'])
    expect(edgesOf(map, 'calls')).toEqual(['src/routes/payments.ts#stripe -> external:stripe'])
  })
})
