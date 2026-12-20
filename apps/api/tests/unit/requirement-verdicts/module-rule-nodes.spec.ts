import type { ArchitectureGraph, CodeMap } from '@coreloom-uml/codemap'
import { test } from '@japa/runner'
import { isRepositoryPath } from '#app/github/services/github-api'
import {
  roundRobinByKind,
  ruleModules,
  ruleNodesByModule,
} from '#app/requirement-verdicts/services/module-rule-nodes'

const step = (key: string, path: string, line: number) => ({ key, name: key, depth: 0, path, line })

const GRAPH: ArchitectureGraph = {
  version: 1,
  nodes: [
    { key: 'app:.', kind: 'application', name: 'api' },
    {
      key: 'domain:app/orders',
      kind: 'domain',
      name: 'orders',
      parent: 'app:.',
      path: 'app/orders',
    },
    {
      key: 'domain:app/orders/refunds',
      kind: 'domain',
      name: 'refunds',
      parent: 'app:.',
      path: 'app/orders/refunds',
    },
    { key: 'lib/', kind: 'module', name: 'lib', parent: 'app:.', path: 'lib' },
    { key: 'start/', kind: 'module', name: 'start', parent: 'app:.', path: 'start' },
  ],
  edges: [],
  processes: [
    {
      key: 'route:. POST /orders',
      kind: 'route',
      name: 'POST /orders',
      parent: 'domain:app/orders',
      route: { method: 'POST', path: '/orders' },
      steps: [
        step('app/orders/controller.ts#OrdersController.store', 'app/orders/controller.ts', 10),
      ],
      stepOrder: 'key',
    },
    {
      key: 'app/orders/refunds/refund_job.ts#RefundJob',
      kind: 'job',
      name: 'RefundJob',
      parent: 'domain:app/orders/refunds',
      steps: [
        step('app/orders/refunds/refund_job.ts#RefundJob', 'app/orders/refunds/refund_job.ts', 3),
      ],
      stepOrder: 'key',
    },
    {
      key: 'app/orders/commands/seed.ts#Seed',
      kind: 'command',
      name: 'Seed',
      parent: 'domain:app/orders',
      steps: [step('app/orders/commands/seed.ts#Seed', 'app/orders/commands/seed.ts', 1)],
      stepOrder: 'key',
    },
    // A forged map: its entries name paths out of the repository.
    {
      key: 'route:. GET /escape',
      kind: 'route',
      name: 'GET /escape',
      parent: 'domain:app/orders',
      steps: [step('x', '../../etc/passwd', 1)],
      stepOrder: 'key',
    },
    {
      key: 'route:. GET /absolute',
      kind: 'route',
      name: 'GET /absolute',
      parent: 'domain:app/orders',
      steps: [step('y', '/etc/shadow', 1)],
      stepOrder: 'key',
    },
    {
      key: 'route:. GET /inside-out',
      kind: 'route',
      name: 'GET /inside-out',
      parent: 'domain:app/orders',
      steps: [step('z', 'app/orders/../../../x.ts', 1)],
      stepOrder: 'key',
    },
  ],
}

const node = (key: string, kind: string, path: string, extra: object = {}) => ({
  key,
  kind,
  name: key.split('#').at(-1) ?? key,
  path,
  line: 2,
  ...extra,
})

const MAP = {
  header: { version: 2, extractor: { name: 'x', version: '1' }, nodeCount: 0, edgeCount: 0 },
  nodes: [
    node('app/orders/validators.ts#createOrder', 'validator', 'app/orders/validators.ts'),
    node('app/orders/refunds/v.ts#refund', 'validator', 'app/orders/refunds/v.ts'),
    node('app/orders/guards.ts#onlyBuyer', 'guard', 'app/orders/guards.ts'),
    // Routes come through their processes: a route node is never placed by its folder.
    node('route:. GET /orders', 'route', 'start/routes.ts'),
    node('route:. GET /refunds', 'route', 'app/orders/refunds/routes.ts'),
    node('app/orders/jobs/x_job.ts#XJob', 'class', 'app/orders/jobs/x_job.ts', { entry: 'job' }),
    node('app/orders/service.ts#total', 'function', 'app/orders/service.ts'),
    // Tests are never read.
    node('app/orders/tests/v.spec.ts#fake', 'validator', 'app/orders/tests/v.spec.ts'),
    node('app/orders/guards.test.ts#fake', 'guard', 'app/orders/guards.test.ts'),
    // Paths out of the repository are never read.
    node('app/orders/../../escape.ts#bad', 'validator', 'app/orders/../../escape.ts'),
    node('/etc/passwd#bad', 'validator', '/etc/passwd'),
    node('../x.ts#bad', 'guard', '../x.ts'),
  ],
  edges: [],
} as unknown as CodeMap

test.group('ruleNodesByModule', () => {
  test('each module reads its validators, guards, routes and jobs; the deepest module holds a file', ({
    assert,
  }) => {
    const byModule = ruleNodesByModule(MAP, GRAPH)
    assert.deepEqual(
      byModule.get('domain:app/orders')?.map((held) => [held.kind, held.key]),
      [
        ['validator', 'app/orders/validators.ts#createOrder'],
        ['guard', 'app/orders/guards.ts#onlyBuyer'],
        ['route', 'route:. POST /orders'],
        ['job', 'app/orders/jobs/x_job.ts#XJob'],
      ],
    )
    // The route is read at its handler.
    assert.deepEqual(byModule.get('domain:app/orders')?.[2], {
      key: 'route:. POST /orders',
      kind: 'route',
      name: 'POST /orders',
      path: 'app/orders/controller.ts',
      line: 10,
    })
    assert.deepEqual(
      byModule.get('domain:app/orders/refunds')?.map((held) => held.key),
      ['app/orders/refunds/v.ts#refund', 'app/orders/refunds/refund_job.ts#RefundJob'],
    )
    assert.deepEqual(byModule.get('lib/'), [])
  })

  test('a module `start/` gets no route node by its folder: routes come through processes', ({
    assert,
  }) => {
    assert.deepEqual(ruleNodesByModule(MAP, GRAPH).get('start/'), [])
    const graph: ArchitectureGraph = {
      ...GRAPH,
      processes: [
        {
          key: 'route:. GET /health',
          kind: 'route',
          name: 'GET /health',
          parent: 'start/',
          steps: [step('start/health.ts#health', 'start/health.ts', 4)],
          stepOrder: 'key',
        },
      ],
    }
    assert.deepEqual(
      ruleNodesByModule(MAP, graph)
        .get('start/')
        ?.map((held) => [held.kind, held.key, held.path]),
      [['route', 'route:. GET /health', 'start/health.ts']],
    )
  })

  test('tests and paths out of the repository are never read, whatever the map says', ({
    assert,
  }) => {
    const all = [...ruleNodesByModule(MAP, GRAPH).values()].flat()
    assert.isNotEmpty(all)
    for (const held of all) {
      assert.isTrue(isRepositoryPath(held.path), held.path)
      assert.notMatch(held.path, /(^|\/)tests?\/|\.(spec|test)\./)
    }
    assert.notInclude(
      all.map((held) => held.key),
      'route:. GET /escape',
    )
  })

  test('only the module asked for, placed as in the whole list', ({ assert }) => {
    const one = ruleNodesByModule(MAP, GRAPH, 'domain:app/orders')
    assert.deepEqual([...one.keys()], ['domain:app/orders'])
    assert.deepEqual(
      one.get('domain:app/orders'),
      ruleNodesByModule(MAP, GRAPH).get('domain:app/orders'),
    )
  })

  test('linear: 10,000 nodes and 20,000 modules within a second', ({ assert }) => {
    const modules = 20_000
    const graph: ArchitectureGraph = {
      version: 1,
      nodes: Array.from({ length: modules }, (_, i) => ({
        key: `domain:src/m${String(i)}`,
        kind: 'domain' as const,
        name: `m${String(i)}`,
        path: `src/m${String(i)}`,
      })),
      edges: [],
      processes: [],
    }
    const map = {
      ...MAP,
      nodes: Array.from({ length: 10_000 }, (_, i) =>
        node(
          `src/m${String(i * 2)}/a/b/c/d/v.ts#v${String(i)}`,
          'validator',
          `src/m${String(i * 2)}/a/b/c/d/v.ts`,
        ),
      ),
    } as unknown as CodeMap
    const started = performance.now()
    const byModule = ruleNodesByModule(map, graph)
    const elapsed = performance.now() - started
    assert.isBelow(elapsed, 1000)
    assert.lengthOf(byModule.get('domain:src/m0') ?? [], 1)
    assert.lengthOf(byModule.get('domain:src/m1') ?? [], 0)
  }).timeout(10_000)

  test('the module list counts what each would read, by key', ({ assert }) => {
    const modules = ruleModules(GRAPH, ruleNodesByModule(MAP, GRAPH))
    assert.deepEqual(
      modules.map((module) => [module.key, module.kind, module.nodes]),
      [
        ['domain:app/orders', 'domain', { validators: 1, guards: 1, routes: 1, jobs: 1 }],
        ['domain:app/orders/refunds', 'domain', { validators: 1, guards: 0, routes: 0, jobs: 1 }],
        ['lib/', 'module', { validators: 0, guards: 0, routes: 0, jobs: 0 }],
        ['start/', 'module', { validators: 0, guards: 0, routes: 0, jobs: 0 }],
      ],
    )
  })
})

test.group('roundRobinByKind', () => {
  test('takes one node of each kind in turn', ({ assert }) => {
    const at = (kind: 'validator' | 'guard' | 'route' | 'job', i: number) => ({
      key: `${kind}${String(i)}`,
      kind,
      name: `${kind}${String(i)}`,
      path: `src/${kind}${String(i)}.ts`,
    })
    const order = roundRobinByKind([
      at('validator', 1),
      at('validator', 2),
      at('validator', 3),
      at('guard', 1),
      at('route', 1),
      at('route', 2),
      at('job', 1),
    ])
    assert.deepEqual(
      order.map((held) => held.key),
      ['validator1', 'guard1', 'route1', 'job1', 'validator2', 'route2', 'validator3'],
    )
  })
})
