import type { ArchitectureGraph, CodeMap } from '@coreloom-uml/codemap'
import { test } from '@japa/runner'
import {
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
    node('route:. GET /orders', 'route', 'start/routes.ts'),
    node('app/orders/jobs/x_job.ts#XJob', 'class', 'app/orders/jobs/x_job.ts', { entry: 'job' }),
    node('app/orders/service.ts#total', 'function', 'app/orders/service.ts'),
    node('app/orders/../../escape.ts#bad', 'validator', 'app/orders/../../escape.ts'),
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
    // A route declared outside every module, a command and a path out of the repository: none.
    assert.deepEqual(byModule.get('lib/'), [])
  })

  test('the module list counts what each would read, by key', ({ assert }) => {
    const modules = ruleModules(GRAPH, ruleNodesByModule(MAP, GRAPH))
    assert.deepEqual(
      modules.map((module) => [module.key, module.kind, module.nodes]),
      [
        ['domain:app/orders', 'domain', { validators: 1, guards: 1, routes: 1, jobs: 1 }],
        ['domain:app/orders/refunds', 'domain', { validators: 1, guards: 0, routes: 0, jobs: 1 }],
        ['lib/', 'module', { validators: 0, guards: 0, routes: 0, jobs: 0 }],
      ],
    )
  })
})
