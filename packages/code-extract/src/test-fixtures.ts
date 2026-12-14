import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** This repository's `apps/api`, in part (see `fixtures/README.md`). */
export const ADONIS_FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'adonis')

/** What `node ace list:routes --json` printed for the same commit, once. */
export function listedRoutes(): {
  pattern: string
  methods: string[]
  handler: { type: string; moduleNameOrPath?: string; method?: string }
  middleware: { type: string; name: string }[]
}[] {
  const raw = JSON.parse(
    readFileSync(join(import.meta.dirname, '..', 'fixtures', 'adonis-routes.json'), 'utf8'),
  ) as { routes: ReturnType<typeof listedRoutes> }[]
  return raw.flatMap((domain) => domain.routes)
}

/** graphify's own `graph.json` of the same files (`packages/codemap/fixtures`). */
export function adonisGraph(): unknown {
  return JSON.parse(
    readFileSync(
      join(import.meta.dirname, '..', '..', 'codemap', 'fixtures', 'adonis-graph.json'),
      'utf8',
    ),
  )
}

export function fixtureText(path: string): string {
  return readFileSync(join(ADONIS_FIXTURE, path), 'utf8')
}
