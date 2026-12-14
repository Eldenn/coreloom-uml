import { describe, expect, it } from 'vitest'
import { readFileFacts } from '../extract.ts'
import { fixtureText, listedRoutes } from '../test-fixtures.ts'

const ROUTES = 'apps/api/start/routes.ts'

/** `GET /projects/:id #app/projects/controllers/projects-controller.show`, one line per verb. */
function lines(
  routes: { method: string; path: string; controller?: string; action?: string }[],
): string[] {
  return routes
    .map((route) => `${route.method} ${route.path} ${route.controller}.${route.action}`)
    .sort()
}

describe('AdonisJS routes of apps/api', () => {
  const { file } = readFileFacts(ROUTES, fixtureText(ROUTES))
  const found = file.facts?.routes ?? []

  it('finds every route node ace list:routes lists, with its verb, path and controller method', () => {
    const listed = listedRoutes().flatMap((route) =>
      route.methods.map((method) => ({
        method,
        path: route.pattern,
        controller: route.handler.moduleNameOrPath,
        action: route.handler.method,
      })),
    )
    const extracted = found.map((route) => ({
      method: route.method,
      path: route.path,
      controller:
        route.handler && 'specifier' in route.handler.controller
          ? route.handler.controller.specifier
          : undefined,
      action: route.handler?.method,
    }))
    expect(listed.length).toBeGreaterThan(200)
    expect(lines(extracted)).toEqual(lines(listed))
  })

  it('finds the named middleware each route goes through', () => {
    const named = (names: string[]) => [...names].sort().join(',')
    const listed = new Map(
      listedRoutes().flatMap((route) =>
        route.methods.map((method) => [
          `${method} ${route.pattern}`,
          named(route.middleware.filter((item) => item.type === 'named').map((item) => item.name)),
        ]),
      ),
    )
    for (const route of found) {
      expect(named(route.middleware), `${route.method} ${route.path}`).toBe(
        listed.get(`${route.method} ${route.path}`),
      )
    }
  })
})
