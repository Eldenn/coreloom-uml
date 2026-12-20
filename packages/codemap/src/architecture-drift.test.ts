import {
  isModelKey,
  MODEL_CHANGE_LIMITS,
  MODEL_KEY_PATTERN,
  MODEL_LIMITS,
  MODEL_RESERVED_KEYS,
} from '@coreloom-uml/uml'
import { describe, expect, it } from 'vitest'
import {
  computeArchitectureDrift,
  DRIFT_MODEL_RULES,
  type DriftLink,
  type DriftModel,
  driftKeyAllocator,
  driftLabel,
  driftModelKey,
} from './architecture-drift.ts'
import { appKey, type CodeEdge, type CodeMap, type CodeNode, domainKey } from './code-map.ts'
import { growth, LINEAR_RATIO_FOR_X4 } from './test-scaling.ts'

const APP = 'apps/api'
const folder = (name: string) => `${APP}/app/${name}`
const domain = (name: string): CodeNode => ({
  key: domainKey(folder(name)),
  name,
  path: folder(name),
  kind: 'domain',
})
const file = (path: string): CodeNode => ({
  key: path,
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  kind: 'file',
})
const fn = (path: string, name: string, line: number): CodeNode => ({
  key: `${path}#${name}`,
  name,
  path,
  line,
  kind: 'function',
})
const imports = (from: string, to: string): CodeEdge => ({
  from,
  to,
  kind: 'imports',
  confidence: 'extracted',
})
const calls = (from: string, to: string): CodeEdge => ({
  from,
  to,
  kind: 'calls',
  confidence: 'extracted',
})

/** A map of the API: its application, the domains named, a file in each, and `edges`. */
function apiMap(domains: readonly string[], edges: readonly CodeEdge[] = []): CodeMap {
  const nodes: CodeNode[] = [{ key: appKey(APP), name: 'api', path: APP, kind: 'app' }]
  for (const name of domains) nodes.push(domain(name), file(`${folder(name)}/service.ts`))
  return {
    header: {
      version: 2,
      extractor: { name: 'test', version: '1' },
      nodeCount: nodes.length,
      edgeCount: edges.length,
    },
    nodes,
    edges: [...edges],
  }
}

const serviceOf = (name: string) => `${folder(name)}/service.ts`
const dependsOn = (from: string, to: string) => imports(serviceOf(from), serviceOf(to))

/** The API container and two components, each linked to its domain; an unlinked "Payments". */
function baseModel(extra: Partial<DriftModel> = {}): DriftModel {
  return {
    elements: [
      { key: 'api', kind: 'container', label: 'API', status: 'current' },
      { key: 'orders', kind: 'component', label: 'Orders', parentKey: 'api', status: 'current' },
      { key: 'billing', kind: 'component', label: 'Billing', parentKey: 'api', status: 'current' },
      { key: 'pay_svc', kind: 'component', label: 'Payments', parentKey: 'api', status: 'current' },
    ],
    relations: [],
    implied: [],
    ...extra,
  }
}

const LINKS: DriftLink[] = [
  { elementKey: 'api', pattern: appKey(APP) },
  { elementKey: 'orders', pattern: domainKey(folder('orders')) },
  { elementKey: 'billing', pattern: domainKey(folder('billing')) },
]

/** The operations of the drift (`computeArchitectureDrift`), its truncated count aside. */
const drift = (input: Parameters<typeof computeArchitectureDrift>[0]) =>
  computeArchitectureDrift(input).operations

describe('computeArchitectureDrift', () => {
  it('proposes nothing between two identical maps', () => {
    const map = apiMap(['orders', 'billing'], [dependsOn('orders', 'billing')])
    expect(drift({ previous: map, next: map, model: baseModel(), links: LINKS })).toEqual([])
  })

  it('creates a component under the linked container for a new domain, then links it', () => {
    const previous = apiMap(['orders', 'billing'])
    const next = apiMap(['orders', 'billing', 'user-accounts'])
    const ops = drift({ previous, next, model: baseModel(), links: LINKS })
    const evidence = [
      { path: folder('user-accounts'), codeKey: domainKey(folder('user-accounts')) },
    ]
    const source = {
      domainKey: domainKey(folder('user-accounts')),
      path: folder('user-accounts'),
      name: 'user-accounts',
    }
    expect(ops).toEqual([
      {
        op: 'create_element',
        key: 'user_accounts',
        kind: 'component',
        parentKey: 'api',
        label: 'User accounts',
        evidence,
        source,
      },
      {
        op: 'link_code',
        key: 'user_accounts',
        codeKeyPattern: domainKey(folder('user-accounts')),
        match: 'exact',
        reason: 'created',
        evidence,
        source,
      },
    ])
  })

  it('only links an unlinked element that has the new domain name, by label or key (O4)', () => {
    const previous = apiMap(['orders', 'billing'])
    const next = apiMap(['orders', 'billing', 'payments', 'pay-svc'])
    const ops = drift({ previous, next, model: baseModel(), links: LINKS })
    expect(
      ops.map((op) => [op.op, 'key' in op ? op.key : '', 'reason' in op ? op.reason : '']),
    ).toEqual([
      // `pay-svc` matches the key `pay_svc` first; `payments` then has no unlinked element left
      // by label (the same one), so it gets a component of its own.
      ['link_code', 'pay_svc', 'name'],
      ['create_element', 'payments', ''],
      ['link_code', 'payments', 'created'],
    ])
    const alone = drift({
      previous,
      next: apiMap(['orders', 'billing', 'payments']),
      model: baseModel(),
      links: LINKS,
    })
    expect(alone).toEqual([
      {
        op: 'link_code',
        key: 'pay_svc',
        codeKeyPattern: domainKey(folder('payments')),
        match: 'exact',
        reason: 'name',
        evidence: [{ path: folder('payments'), codeKey: domainKey(folder('payments')) }],
        source: {
          domainKey: domainKey(folder('payments')),
          path: folder('payments'),
          name: 'payments',
        },
      },
    ])
  })

  it('never links by name an element that holds a pattern, nor a deprecated one', () => {
    const model = baseModel()
    const links = [...LINKS, { elementKey: 'pay_svc', pattern: 'apps/api/app/legacy/pay.ts' }]
    const ops = drift({
      previous: apiMap(['orders']),
      next: apiMap(['orders', 'payments']),
      model,
      links,
    })
    expect(ops.map((op) => op.op)).toEqual(['create_element', 'link_code'])
  })

  it('proposes nothing for a new domain of an application linked to no container', () => {
    const links = LINKS.filter((link) => link.elementKey !== 'api')
    expect(
      drift({
        previous: apiMap(['orders']),
        next: apiMap(['orders', 'search']),
        model: baseModel(),
        links,
      }),
    ).toEqual([])
  })

  it('draws a new dependency between two covered domains as a relation "Uses"', () => {
    const previous = apiMap(['orders', 'billing'])
    const next = apiMap(['orders', 'billing'], [dependsOn('orders', 'billing')])
    expect(drift({ previous, next, model: baseModel(), links: LINKS })).toEqual([
      {
        op: 'create_relation',
        fromKey: 'orders',
        toKey: 'billing',
        label: 'Uses',
        evidence: [
          // The importing file first, then the imported one.
          { path: serviceOf('orders'), codeKey: serviceOf('orders') },
          { path: serviceOf('billing'), codeKey: serviceOf('billing') },
        ],
      },
    ])
  })

  it('cites the first importing node, with its line', () => {
    const source = serviceOf('orders')
    const previous = apiMap(['orders', 'billing'])
    const next = apiMap(
      ['orders', 'billing'],
      [
        calls(`${source}#late`, serviceOf('billing')),
        calls(`${source}#early`, serviceOf('billing')),
      ],
    )
    next.nodes.push(fn(source, 'late', 30), fn(source, 'early', 4))
    const [op] = drift({ previous, next, model: baseModel(), links: LINKS })
    expect(op?.evidence).toContainEqual({ path: source, line: 4, codeKey: `${source}#early` })
  })

  it('draws no relation the model holds already, whatever its label, nor one it implies', () => {
    const previous = apiMap(['orders', 'billing'])
    const next = apiMap(['orders', 'billing'], [dependsOn('orders', 'billing')])
    const stored = baseModel({
      relations: [{ fromKey: 'orders', toKey: 'billing', label: 'Bills' }],
    })
    expect(drift({ previous, next, model: stored, links: LINKS })).toEqual([])
    const implied = baseModel({ implied: [{ fromKey: 'orders', toKey: 'billing' }] })
    expect(drift({ previous, next, model: implied, links: LINKS })).toEqual([])
  })

  it('draws no relation inside one element, nor from an element to its own container', () => {
    const links = LINKS.filter((link) => link.elementKey !== 'billing')
    const previous = apiMap(['orders', 'billing'])
    const next = apiMap(['orders', 'billing'], [dependsOn('orders', 'billing')])
    // `billing` is covered by the API itself now: orders → api is a component to its container.
    expect(drift({ previous, next, model: baseModel(), links })).toEqual([])
  })

  it('draws a relation from a new domain once it gets its component', () => {
    const previous = apiMap(['orders'])
    const next = apiMap(['orders', 'shipping'], [dependsOn('shipping', 'orders')])
    const ops = drift({ previous, next, model: baseModel(), links: LINKS })
    expect(ops.map((op) => op.op)).toEqual(['create_element', 'link_code', 'create_relation'])
    expect(ops[2]).toMatchObject({ fromKey: 'shipping', toKey: 'orders', label: 'Uses' })
  })

  it('removes a relation whose code dependencies are all gone', () => {
    const model = baseModel({ relations: [{ fromKey: 'orders', toKey: 'billing', label: 'Uses' }] })
    const previous = apiMap(['orders', 'billing'], [dependsOn('orders', 'billing')])
    const next = apiMap(['orders', 'billing'])
    expect(drift({ previous, next, model, links: LINKS })).toEqual([
      {
        op: 'remove_relation',
        fromKey: 'orders',
        toKey: 'billing',
        label: 'Uses',
        evidence: [{ path: serviceOf('orders'), codeKey: serviceOf('orders') }],
      },
    ])
  })

  it('keeps a relation the code never backed, and one some dependency still backs', () => {
    const model = baseModel({
      relations: [{ fromKey: 'billing', toKey: 'orders', label: 'Reads' }],
    })
    const map = apiMap(['orders', 'billing'])
    expect(drift({ previous: map, next: map, model, links: LINKS })).toEqual([])
  })

  it('deprecates an element whose patterns covered code and cover nothing now', () => {
    const previous = apiMap(['orders', 'billing'])
    const next = apiMap(['orders'])
    expect(drift({ previous, next, model: baseModel(), links: LINKS })).toEqual([
      {
        op: 'deprecate_element',
        key: 'billing',
        evidence: [{ path: folder('billing'), codeKey: domainKey(folder('billing')) }],
      },
    ])
  })

  it('never deprecates an element already deprecated, nor one that covered nothing before', () => {
    const model = baseModel()
    const deprecated = {
      ...model,
      elements: model.elements.map((element) =>
        element.key === 'billing' ? { ...element, status: 'deprecated' } : element,
      ),
    }
    expect(
      drift({
        previous: apiMap(['orders', 'billing']),
        next: apiMap(['orders']),
        model: deprecated,
        links: LINKS,
      }),
    ).toEqual([])
    expect(
      drift({
        previous: apiMap(['orders']),
        next: apiMap(['orders']),
        model,
        links: LINKS,
      }),
    ).toEqual([])
  })

  it('leaves outside packages and outside services out', () => {
    const previous = apiMap(['orders', 'billing'])
    const next = apiMap(
      ['orders', 'billing'],
      [
        imports(serviceOf('orders'), 'module:stripe'),
        calls(serviceOf('orders'), 'external:api.stripe.com'),
      ],
    )
    next.nodes.push(
      { key: 'module:stripe', name: 'stripe', kind: 'module' },
      { key: 'external:api.stripe.com', name: 'api.stripe.com', kind: 'external' },
    )
    expect(drift({ previous, next, model: baseModel(), links: LINKS })).toEqual([])
  })

  it('gives the same operations in the same order whatever the order of the input', () => {
    const model = baseModel({ relations: [{ fromKey: 'billing', toKey: 'orders', label: 'Uses' }] })
    const previous = apiMap(['orders', 'billing', 'legacy'], [dependsOn('billing', 'orders')])
    const next = apiMap(
      ['orders', 'billing', 'zeta', 'alpha', 'payments'],
      [dependsOn('orders', 'billing'), dependsOn('alpha', 'orders'), dependsOn('zeta', 'billing')],
    )
    const links = [...LINKS, { elementKey: 'pay_svc', pattern: domainKey(folder('legacy')) }]
    const once = drift({ previous, next, model, links })
    const reversed = drift({
      previous: {
        ...previous,
        nodes: [...previous.nodes].reverse(),
        edges: [...previous.edges].reverse(),
      },
      next: { ...next, nodes: [...next.nodes].reverse(), edges: [...next.edges].reverse() },
      model: { ...model, elements: [...model.elements].reverse() },
      links: [...links].reverse(),
    })
    expect(reversed).toEqual(once)
    expect(drift({ previous, next, model, links })).toEqual(once)
    expect(once.map((op) => op.op)).toEqual([
      'create_element',
      'link_code',
      'create_element',
      'link_code',
      'create_element',
      'link_code',
      'create_relation',
      'create_relation',
      'create_relation',
      'remove_relation',
      'deprecate_element',
    ])
  })

  it('stops at what one batch can hold of new domains, in key order, never splitting a pair', () => {
    const names = Array.from({ length: 60 }, (_, i) => `d${String(i).padStart(2, '0')}`)
    const result = computeArchitectureDrift({
      previous: apiMap(['orders']),
      next: apiMap(['orders', ...names]),
      model: baseModel(),
      links: LINKS,
    })
    const ops = result.operations
    expect(ops).toHaveLength(DRIFT_MODEL_RULES.changesPerBatch)
    expect(ops.filter((op) => op.op === 'create_element').map((op) => op.key)).toEqual(
      names.slice(0, DRIFT_MODEL_RULES.changesPerBatch / 2),
    )
    expect(ops.at(-1)?.op).toBe('link_code')
    // Thirty-five domains of two operations each are left out, and said so.
    expect(result.truncated).toBe(70)
  })

  it('reads no domain the caller skips, before the window: the next ones take its place', () => {
    const names = Array.from({ length: 30 }, (_, i) => `d${String(i).padStart(2, '0')}`)
    const skipped = new Set(names.slice(0, 10).map((name) => domainKey(folder(name))))
    const result = computeArchitectureDrift({
      previous: apiMap(['orders']),
      next: apiMap(['orders', ...names]),
      model: baseModel(),
      links: LINKS,
      skipDomains: skipped,
    })
    expect(
      result.operations.filter((op) => op.op === 'create_element').map((op) => op.key),
    ).toEqual(names.slice(10, 30))
    expect(result.truncated).toBe(0)
  })

  it('still takes a single link that fits after a pair that does not', () => {
    // One link (an unlinked "Aaa"), 24 pairs: 49 operations; the 25th pair does not fit, the
    // domain named after "Payments" (a link) still does.
    const names = [
      'aaa',
      ...Array.from({ length: 25 }, (_, i) => `d${String(i).padStart(2, '0')}`),
      'payments',
    ]
    const model = baseModel()
    const result = computeArchitectureDrift({
      previous: apiMap(['orders']),
      next: apiMap(['orders', ...names]),
      model: {
        ...model,
        elements: [
          ...model.elements,
          { key: 'aaa', kind: 'component', label: 'Aaa', parentKey: 'api', status: 'current' },
        ],
      },
      links: LINKS,
    })
    expect(result.operations.at(-1)).toMatchObject({ op: 'link_code', key: 'pay_svc' })
    expect(result.operations).toHaveLength(DRIFT_MODEL_RULES.changesPerBatch)
    expect(result.truncated).toBe(2)
  })

  // Measured on a laptop (best of 2): new dependencies 0.28 s then 1.43 s, gone ones 0.18 s then
  // 0.82 s, a ratio of about 5 for ×4 edges (×16 if quadratic; the quadratic version took 126 s
  // at 400 x 400). A CI runner is slower, the ratio is not.
  it('stays linear on cross-imports: 350 x 350 then 700 x 700 sub-modules of two linked domains, 200 links', () => {
    const crossed = (size: number, withEdges: boolean): CodeMap => {
      const subs = (owner: string) =>
        Array.from({ length: size }, (_, i) => `${folder(owner)}/s${String(i).padStart(3, '0')}`)
      const map = apiMap(['orders', 'billing'])
      for (const path of [...subs('orders'), ...subs('billing')]) {
        map.nodes.push(
          { key: domainKey(path), name: path.slice(-4), path, kind: 'domain' },
          file(`${path}/x.ts`),
        )
      }
      if (withEdges)
        for (const from of subs('orders'))
          for (const to of subs('billing')) map.edges.push(imports(`${from}/x.ts`, `${to}/x.ts`))
      return map
    }
    const others = Array.from({ length: 198 }, (_, i) => `other_${i}`)
    const model = baseModel({ relations: [] })
    const elements = [
      ...model.elements,
      ...others.map((key) => ({
        key,
        kind: 'component',
        label: key,
        parentKey: 'api',
        status: 'current',
      })),
    ]
    const links = [
      ...LINKS.filter((link) => link.elementKey !== 'api'),
      ...others.map((key) => ({ elementKey: key, pattern: domainKey(`apps/other/${key}`) })),
    ]
    expect(links).toHaveLength(200)
    const related = {
      ...model,
      elements,
      relations: [{ fromKey: 'orders', toKey: 'billing', label: 'Uses' }],
    }
    const maps = (size: number) => ({ empty: crossed(size, false), full: crossed(size, true) })
    const small = maps(350)
    const large = maps(700)
    expect(large.full.edges.length).toBeGreaterThanOrEqual(490_000)

    let added: ReturnType<typeof drift> = []
    const adding = growth(
      () =>
        drift({ previous: small.empty, next: small.full, model: { ...model, elements }, links }),
      () => {
        added = drift({
          previous: large.empty,
          next: large.full,
          model: { ...model, elements },
          links,
        })
      },
      2,
    )
    expect(adding.ratio, `new dependencies ${JSON.stringify(adding)}`).toBeLessThan(
      LINEAR_RATIO_FOR_X4,
    )
    expect(adding.large, 'new dependencies').toBeLessThan(15_000)
    expect(added.map((op) => op.op)).toEqual(['create_relation'])
    expect(added[0]?.evidence.length).toBeLessThanOrEqual(DRIFT_MODEL_RULES.evidencePerOperation)

    let removed: ReturnType<typeof drift> = []
    const removing = growth(
      () => drift({ previous: small.full, next: small.empty, model: related, links }),
      () => {
        removed = drift({ previous: large.full, next: large.empty, model: related, links })
      },
      2,
    )
    expect(removing.ratio, `gone dependencies ${JSON.stringify(removing)}`).toBeLessThan(
      LINEAR_RATIO_FOR_X4,
    )
    expect(removing.large, 'gone dependencies').toBeLessThan(15_000)
    expect(removed.map((op) => op.op)).toEqual(['remove_relation'])
    expect(removed[0]?.evidence.length).toBeLessThanOrEqual(DRIFT_MODEL_RULES.evidencePerOperation)
  }, 120_000)

  it('links an unlinked element whose key is the key the name would make, whatever the case (O4)', () => {
    for (const [folderName, key] of [
      ['équipe', 'equipe'],
      ['title', 'title_module'],
      ['Ünïcode-thing', 'Unicode_thing'],
    ] as const) {
      const model = baseModel()
      const withOne = {
        ...model,
        elements: [
          ...model.elements,
          { key, kind: 'component', label: 'Something else', parentKey: 'api', status: 'current' },
        ],
      }
      const ops = drift({
        previous: apiMap(['orders']),
        next: apiMap(['orders', folderName]),
        model: withOne,
        links: LINKS,
      })
      expect(
        ops.map((op) => [op.op, 'key' in op ? op.key : '']),
        folderName,
      ).toEqual([['link_code', key]])
    }
  })

  it('links by name only an element under the application container, or one with no parent', () => {
    const model = baseModel()
    const elsewhere = {
      ...model,
      elements: [
        ...model.elements.filter((element) => element.key !== 'pay_svc'),
        { key: 'web', kind: 'container', label: 'Web', status: 'current' },
        {
          key: 'payments',
          kind: 'component',
          label: 'Payments',
          parentKey: 'web',
          status: 'current',
        },
      ],
    }
    const ops = drift({
      previous: apiMap(['orders']),
      next: apiMap(['orders', 'payments']),
      model: elsewhere,
      links: LINKS,
    })
    // The web's "Payments" is not the API's: a component of its own, under the API.
    expect(ops.map((op) => [op.op, 'key' in op ? op.key : ''])).toEqual([
      ['create_element', 'payments_2'],
      ['link_code', 'payments_2'],
    ])
    const loose = {
      ...model,
      elements: [
        ...model.elements.filter((element) => element.key !== 'pay_svc'),
        { key: 'payments', kind: 'container', label: 'Payments', status: 'current' },
      ],
    }
    expect(
      drift({
        previous: apiMap(['orders']),
        next: apiMap(['orders', 'payments']),
        model: loose,
        links: LINKS,
      }).map((op) => [op.op, 'key' in op ? op.key : '']),
    ).toEqual([['link_code', 'payments']])
  })

  it('stays linear on a hostile map: 12,500 then 50,000 new domains of one name, or of a reserved one', () => {
    for (const name of ['x', 'title']) {
      const mapOf = (count: number) => {
        const next = apiMap(['orders'])
        for (let i = 0; i < count; i += 1) {
          const path = `${folder(`d${i}`)}/${name}`
          next.nodes.push({ key: domainKey(path), name, path, kind: 'domain' })
        }
        return next
      }
      const run = (next: CodeMap) =>
        drift({ previous: apiMap(['orders']), next, model: baseModel(), links: LINKS })
      const small = mapOf(12_500)
      const large = mapOf(50_000)
      let ops: ReturnType<typeof drift> = []
      // Measured on a laptop: about 21 ms then 100 ms; the quadratic suffix loop took 80 s at 40,000.
      const timed = growth(
        () => run(small),
        () => {
          ops = run(large)
        },
      )
      expect(timed.ratio, `${name} ${JSON.stringify(timed)}`).toBeLessThan(LINEAR_RATIO_FOR_X4)
      expect(timed.large, name).toBeLessThan(5000)
      expect(ops).toHaveLength(DRIFT_MODEL_RULES.changesPerBatch)
      expect(new Set(ops.map((op) => ('key' in op ? op.key : ''))).size).toBe(
        DRIFT_MODEL_RULES.changesPerBatch / 2,
      )
    }
  })

  it('stays linear when none of 12,500 then 50,000 new domains is proposed (an application of no container)', () => {
    const mapOf = (count: number) => {
      const next = apiMap(['orders'])
      next.nodes.push({ key: appKey('apps/other'), name: 'other', path: 'apps/other', kind: 'app' })
      for (let i = 0; i < count; i += 1) {
        const path = `apps/other/app/d${i}/x`
        next.nodes.push({ key: domainKey(path), name: 'x', path, kind: 'domain' })
      }
      return next
    }
    const run = (next: CodeMap) =>
      drift({ previous: apiMap(['orders']), next, model: baseModel(), links: LINKS })
    const small = mapOf(12_500)
    const large = mapOf(50_000)
    let ops: ReturnType<typeof drift> = [{ op: 'deprecate_element', key: 'x', evidence: [] }]
    const timed = growth(
      () => run(small),
      () => {
        ops = run(large)
      },
    )
    expect(timed.ratio, JSON.stringify(timed)).toBeLessThan(LINEAR_RATIO_FOR_X4)
    expect(timed.large).toBeLessThan(5000)
    expect(ops).toEqual([])
  })

  it('names the domain each new-domain operation comes from, as the map says it', () => {
    const ops = drift({
      previous: apiMap(['orders']),
      next: apiMap(['orders', 'user-accounts']),
      model: baseModel(),
      links: LINKS,
    })
    const source = {
      domainKey: domainKey(folder('user-accounts')),
      path: folder('user-accounts'),
      name: 'user-accounts',
    }
    expect(ops.map((op) => ('source' in op ? op.source : null))).toEqual([source, source])
  })
})

describe('driftKeyAllocator', () => {
  it('gives each name its own key, suffixes counted per base, the taken ones skipped', () => {
    const next = driftKeyAllocator(['orders', 'Orders_3'])
    expect(['orders', 'orders', 'orders', 'title', 'title'].map(next)).toEqual([
      'orders_2',
      'orders_4',
      'orders_5',
      'title_module',
      'title_module_2',
    ])
  })

  it('allocates 25,000 then 100,000 keys of one name in linear time', () => {
    let next = driftKeyAllocator([])
    const allocate = (count: number) => () => {
      next = driftKeyAllocator([])
      for (let i = 0; i < count; i += 1) next('x')
    }
    const timed = growth(allocate(25_000), allocate(100_000))
    expect(timed.ratio, JSON.stringify(timed)).toBeLessThan(LINEAR_RATIO_FOR_X4)
    expect(timed.large).toBeLessThan(5000)
    expect(next('x')).toBe('x_100001')
  })
})

describe('driftModelKey', () => {
  const none = new Set<string>()

  it('makes a key of the model from a folder name', () => {
    expect(driftModelKey('user-accounts', none)).toBe('user_accounts')
    expect(driftModelKey('2fa', none)).toBe('_2fa')
    expect(driftModelKey('café', none)).toBe('cafe')
    expect(driftModelKey('---', none)).toBe('module')
    expect(driftModelKey('Title', none)).toBe('Title_module')
    expect(driftModelKey('x'.repeat(100), none)).toHaveLength(MODEL_LIMITS.keyLength)
  })

  it('never takes a key that differs from a taken one only by case', () => {
    expect(driftModelKey('orders', new Set(['orders']))).toBe('orders_2')
    expect(driftModelKey('Orders', new Set(['orders', 'orders_2']))).toBe('Orders_3')
  })

  it('always answers a key the model takes', () => {
    for (const name of [
      'user-accounts',
      '9lives',
      'title',
      'Ünïcode',
      '日本',
      'a.b',
      'x'.repeat(90),
    ]) {
      const key = driftModelKey(name, new Set([name.toLowerCase()]))
      expect(isModelKey(key)).toBe(true)
    }
  })

  it('makes a label from a folder name', () => {
    expect(driftLabel('user-accounts')).toBe('User accounts')
    expect(driftLabel('payments')).toBe('Payments')
  })
})

describe('DRIFT_MODEL_RULES', () => {
  it('copies the rules of packages/uml', () => {
    expect(DRIFT_MODEL_RULES.keyPattern.source).toBe(MODEL_KEY_PATTERN.source)
    expect(DRIFT_MODEL_RULES.keyLength).toBe(MODEL_LIMITS.keyLength)
    expect(DRIFT_MODEL_RULES.labelLength).toBe(MODEL_LIMITS.labelLength)
    expect([...DRIFT_MODEL_RULES.reservedKeys]).toEqual([...MODEL_RESERVED_KEYS])
    expect(DRIFT_MODEL_RULES.evidencePerOperation).toBe(MODEL_CHANGE_LIMITS.evidence)
    expect(DRIFT_MODEL_RULES.evidencePath).toBe(MODEL_CHANGE_LIMITS.evidencePath)
    expect(DRIFT_MODEL_RULES.codeKey).toBe(MODEL_CHANGE_LIMITS.codeKey)
    expect(DRIFT_MODEL_RULES.changesPerBatch).toBe(MODEL_CHANGE_LIMITS.changesPerBatch)
  })
})
