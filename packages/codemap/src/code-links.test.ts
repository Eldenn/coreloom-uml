import { describe, expect, it } from 'vitest'
import {
  type CodeLink,
  codeOwners,
  codePatternProblem,
  edgeCoverageSlice,
  matchCodePattern,
  ownerFinder,
  parseCodePattern,
  pathOwner,
  type SuggestableElement,
  suggestCodeLinks,
} from './code-links.ts'
import {
  appKey,
  CODE_MAP_LIMITS,
  type CodeEdge,
  type CodeMap,
  type CodeNode,
  columnKey,
  domainKey,
  externalKey,
  routeKey,
  tableKey,
} from './code-map.ts'
import { coreloomMap } from './test-fixtures.ts'
import { growth, LINEAR_RATIO_FOR_X4 } from './test-scaling.ts'

const API = 'apps/api'
const PROJECTS = `${API}/app/projects`
const BILLING = `${API}/app/billing`
const CONTROLLER = `${PROJECTS}/controllers/projects-controller.ts`
const SHOW = `${CONTROLLER}#ProjectsController.show`
const SERVICE = `${PROJECTS}/services/owned-project.ts`
const FIND = `${SERVICE}#findOwnedProject`
const INVOICES = `${BILLING}/services/invoices.ts`
const CHARGE = `${INVOICES}#charge`
const ROUTE = routeKey('GET', '/projects/:id', API)
const BILLING_ROUTE = routeKey('POST', '/invoices', API)
const PROJECTS_TABLE = tableKey('projects', API)
const NAME_COLUMN = columnKey('projects', 'name', API)
const SHARED_TABLE = tableKey('audit_logs', API)
const STRIPE = externalKey('api.stripe.com')

const edge = (from: string, to: string, kind: CodeEdge['kind']): CodeEdge => ({
  from,
  to,
  kind,
  confidence: 'extracted',
})

/** An application with two domains, a route each, tables and an outside service. */
function sampleMap(): CodeMap {
  const nodes: CodeNode[] = [
    { key: appKey(API), name: 'api', kind: 'app', path: API },
    { key: domainKey(PROJECTS), name: 'projects', kind: 'domain', path: PROJECTS },
    { key: domainKey(BILLING), name: 'billing', kind: 'domain', path: BILLING },
    { key: CONTROLLER, name: 'projects-controller.ts', kind: 'file', path: CONTROLLER },
    { key: SHOW, name: 'show', kind: 'method', path: CONTROLLER, line: 10 },
    { key: SERVICE, name: 'owned-project.ts', kind: 'file', path: SERVICE },
    { key: FIND, name: 'findOwnedProject', kind: 'function', path: SERVICE, line: 3 },
    { key: INVOICES, name: 'invoices.ts', kind: 'file', path: INVOICES },
    { key: CHARGE, name: 'charge', kind: 'function', path: INVOICES, line: 5 },
    {
      key: `${API}/start/routes.ts`,
      name: 'routes.ts',
      kind: 'file',
      path: `${API}/start/routes.ts`,
    },
    {
      key: ROUTE,
      name: 'GET /projects/:id',
      kind: 'route',
      path: `${API}/start/routes.ts`,
      route: { method: 'GET', path: '/projects/:id' },
    },
    {
      key: BILLING_ROUTE,
      name: 'POST /invoices',
      kind: 'route',
      path: `${API}/start/routes.ts`,
      route: { method: 'POST', path: '/invoices' },
    },
    { key: PROJECTS_TABLE, name: 'projects', kind: 'table', path: `${API}/database/m.ts` },
    { key: NAME_COLUMN, name: 'name', kind: 'column' },
    { key: SHARED_TABLE, name: 'audit_logs', kind: 'table' },
    { key: STRIPE, name: 'api.stripe.com', kind: 'external' },
    { key: 'module:zod', name: 'zod', kind: 'module' },
  ]
  const edges: CodeEdge[] = [
    edge(appKey(API), domainKey(PROJECTS), 'contains'),
    edge(appKey(API), domainKey(BILLING), 'contains'),
    edge(domainKey(PROJECTS), CONTROLLER, 'contains'),
    edge(domainKey(PROJECTS), SERVICE, 'contains'),
    edge(domainKey(BILLING), INVOICES, 'contains'),
    edge(CONTROLLER, SHOW, 'contains'),
    edge(SERVICE, FIND, 'contains'),
    edge(INVOICES, CHARGE, 'contains'),
    edge(PROJECTS_TABLE, NAME_COLUMN, 'contains'),
    edge(SHOW, ROUTE, 'serves'),
    edge(CHARGE, BILLING_ROUTE, 'serves'),
    edge(FIND, PROJECTS_TABLE, 'reads'),
    edge(SHOW, PROJECTS_TABLE, 'writes'),
    // Both domains write the audit log: projects twice, billing once.
    edge(SHOW, SHARED_TABLE, 'writes'),
    edge(FIND, SHARED_TABLE, 'writes'),
    edge(CHARGE, SHARED_TABLE, 'writes'),
    edge(CHARGE, STRIPE, 'calls'),
    edge(FIND, 'module:zod', 'imports'),
  ]
  return {
    header: {
      version: 2,
      extractor: { name: 'test', version: '1' },
      nodeCount: nodes.length,
      edgeCount: edges.length,
    },
    nodes,
    edges,
  }
}

const ownerOf = (owners: ReturnType<typeof codeOwners<string>>, key: string) =>
  owners.get(key)?.owner

describe('parseCodePattern and codePatternProblem', () => {
  it('reads an app, a domain and a file pattern', () => {
    expect(parseCodePattern('app:apps/api')).toEqual({ kind: 'app', folder: 'apps/api' })
    expect(parseCodePattern('app:.')).toEqual({ kind: 'app', folder: '' })
    expect(parseCodePattern(`domain:${PROJECTS}`)).toEqual({ kind: 'domain', folder: PROJECTS })
    expect(parseCodePattern(CONTROLLER)).toEqual({ kind: 'file', path: CONTROLLER })
  })

  it.each([
    ['', 'empty'],
    ['route:apps/api GET /projects', 'another kind of key'],
    ['table:apps/api projects', 'another kind of key'],
    ['external:redis', 'another kind of key'],
    ['module:zod', 'another kind of key'],
    ['system:store:postgres', 'another kind of key'],
    [`${CONTROLLER}#ProjectsController`, 'a symbol'],
    ['apps/api/app/projects/', 'a folder key'],
    ['domain:apps/../etc', 'a dot-dot segment'],
    ['apps/../../etc/passwd', 'a dot-dot segment'],
    ['/etc/passwd', 'an absolute path'],
    ['app:/srv', 'an absolute folder'],
    ['apps\\api\\x.ts', 'a backslash'],
    ['apps/api/\u0000x.ts', 'a control character'],
    ['domain:apps/\u202Eapi', 'a format character'],
    ['domain:', 'an empty folder'],
    ['app:', 'an empty folder'],
    ['C:/repo/x.ts', 'a drive letter'],
  ])('refuses %j (%s)', (pattern) => {
    expect(parseCodePattern(pattern)).toBeNull()
    expect(codePatternProblem(pattern)).toEqual(expect.any(String))
  })

  it('refuses a pattern past the key length', () => {
    const long = `domain:${'a/'.repeat(CODE_MAP_LIMITS.key)}b`
    expect(codePatternProblem(long)).toMatch(/long/)
  })

  it('says nothing of a good pattern', () => {
    expect(codePatternProblem('app:apps/api')).toBeUndefined()
    expect(codePatternProblem(CONTROLLER)).toBeUndefined()
  })
})

describe('matchCodePattern', () => {
  it('covers what is inside a folder pattern, and a file pattern with its symbols', () => {
    const domain = parseCodePattern(`domain:${PROJECTS}`)
    const file = parseCodePattern(CONTROLLER)
    if (!domain || !file) throw new Error('expected patterns')
    expect(matchCodePattern(domain, { kind: 'method', path: CONTROLLER })).toBe(true)
    expect(matchCodePattern(domain, { kind: 'domain', path: PROJECTS })).toBe(true)
    expect(matchCodePattern(domain, { kind: 'file', path: `${PROJECTS}-old/x.ts` })).toBe(false)
    expect(matchCodePattern(file, { kind: 'method', path: CONTROLLER })).toBe(true)
    expect(matchCodePattern(file, { kind: 'file', path: SERVICE })).toBe(false)
    // A route, a table, an outside service are never covered by their path.
    expect(matchCodePattern(domain, { kind: 'route', path: `${PROJECTS}/routes.ts` })).toBe(false)
  })

  it('covers a root application by the root app pattern', () => {
    const root = parseCodePattern('app:.')
    if (!root) throw new Error('expected a pattern')
    expect(matchCodePattern(root, { kind: 'app' })).toBe(true)
    expect(matchCodePattern(root, { kind: 'file', path: 'src/index.ts' })).toBe(true)
  })
})

describe('codeOwners', () => {
  it("covers a domain pattern's files and symbols, and the domain itself", () => {
    const owners = codeOwners(sampleMap(), [{ owner: 'projects', pattern: `domain:${PROJECTS}` }])
    for (const key of [domainKey(PROJECTS), CONTROLLER, SHOW, SERVICE, FIND]) {
      expect(ownerOf(owners, key)).toBe('projects')
    }
    expect(owners.get(SHOW)).toEqual({
      owner: 'projects',
      pattern: `domain:${PROJECTS}`,
      through: 'path',
    })
    expect(owners.has(INVOICES)).toBe(false)
    expect(owners.has(appKey(API))).toBe(false)
    expect(owners.has('module:zod')).toBe(false)
  })

  it("covers a file pattern's symbols only", () => {
    const owners = codeOwners(sampleMap(), [{ owner: 'show', pattern: CONTROLLER }])
    expect([...owners.keys()].sort()).toEqual(
      [CONTROLLER, SHOW, ROUTE, PROJECTS_TABLE, NAME_COLUMN, SHARED_TABLE].sort(),
    )
  })

  it('covers a route through serves, and a table (with its columns) through reads or writes', () => {
    const owners = codeOwners(sampleMap(), [{ owner: 'projects', pattern: `domain:${PROJECTS}` }])
    expect(owners.get(ROUTE)).toEqual({
      owner: 'projects',
      pattern: `domain:${PROJECTS}`,
      through: 'edge',
    })
    expect(ownerOf(owners, PROJECTS_TABLE)).toBe('projects')
    expect(ownerOf(owners, NAME_COLUMN)).toBe('projects')
    expect(owners.has(BILLING_ROUTE)).toBe(false)
    expect(owners.has(STRIPE)).toBe(false)
  })

  it('covers an outside service through calls', () => {
    const owners = codeOwners(sampleMap(), [{ owner: 'billing', pattern: INVOICES }])
    expect(ownerOf(owners, STRIPE)).toBe('billing')
    expect(ownerOf(owners, BILLING_ROUTE)).toBe('billing')
  })

  it('gives a node to the deepest pattern', () => {
    const links: CodeLink<string>[] = [
      { owner: 'api', pattern: appKey(API) },
      { owner: 'projects', pattern: domainKey(PROJECTS) },
      { owner: 'controller', pattern: CONTROLLER },
    ]
    const owners = codeOwners(sampleMap(), links)
    expect(ownerOf(owners, appKey(API))).toBe('api')
    expect(ownerOf(owners, INVOICES)).toBe('api')
    expect(ownerOf(owners, `${API}/start/routes.ts`)).toBe('api')
    expect(ownerOf(owners, domainKey(PROJECTS))).toBe('projects')
    expect(ownerOf(owners, FIND)).toBe('projects')
    expect(ownerOf(owners, SHOW)).toBe('controller')
    expect(owners.get(SHOW)?.pattern).toBe(CONTROLLER)
  })

  it('gives a node reached from several owners to the one with the most edges, then the smallest', () => {
    const links: CodeLink<string>[] = [
      { owner: 'zprojects', pattern: domainKey(PROJECTS) },
      { owner: 'billing', pattern: domainKey(BILLING) },
    ]
    // Projects writes the audit log twice, billing once.
    expect(ownerOf(codeOwners(sampleMap(), links), SHARED_TABLE)).toBe('zprojects')
    // One edge each: the smallest owner wins.
    const tie: CodeLink<string>[] = [
      { owner: 'zcontroller', pattern: CONTROLLER },
      { owner: 'billing', pattern: domainKey(BILLING) },
    ]
    expect(ownerOf(codeOwners(sampleMap(), tie), SHARED_TABLE)).toBe('billing')
  })

  it('answers a folder or a file by its path alone, as the map would', () => {
    const links: CodeLink<string>[] = [
      { owner: 'api', pattern: appKey(API) },
      { owner: 'projects', pattern: domainKey(PROJECTS) },
    ]
    const owners = codeOwners(sampleMap(), links)
    expect(pathOwner(links, PROJECTS)).toEqual(owners.get(domainKey(PROJECTS)))
    expect(pathOwner(links, `${API}/app/lib`)?.owner).toBe('api')
    expect(pathOwner(links, 'apps/web/src')).toBeUndefined()
    expect(pathOwner([{ owner: 'root', pattern: 'app:.' }], '')?.owner).toBe('root')
  })

  it('ownerFinder answers what pathOwner answers, indexing the links once', () => {
    const links: CodeLink<string>[] = [
      { owner: 'api', pattern: appKey(API) },
      { owner: 'projects', pattern: domainKey(PROJECTS) },
      ...Array.from({ length: 200 }, (_, i) => ({ owner: `x${i}`, pattern: domainKey(`z/${i}`) })),
    ]
    const find = ownerFinder(links)
    for (const path of [PROJECTS, `${API}/app/lib`, 'apps/web/src', `${PROJECTS}/a/b`]) {
      expect(find(path), path).toEqual(pathOwner(links, path))
      expect(find(path), path).toEqual(pathOwner(links, path))
    }
    // Counted, not timed: under load a CI runner slows the larger of two sizes more than the smaller.
    let reads = 0
    const counted = links.map(({ owner, pattern }) => ({
      owner,
      get pattern() {
        reads += 1
        return pattern
      },
    }))
    const fresh = ownerFinder(counted)
    fresh(`${PROJECTS}/f`)
    const indexed = reads
    expect(indexed).toBeGreaterThanOrEqual(links.length)
    for (let i = 0; i < 1000; i += 1) fresh(`${PROJECTS}/f${i}`)
    expect(reads).toBe(indexed)
  })

  it('never lets a file pattern naming a folder take that folder from its app or domain pattern', () => {
    const links: CodeLink<string>[] = [
      { owner: 'api', pattern: appKey(API) },
      // The `app:` prefix forgotten: a file pattern whose path is the application's folder.
      { owner: 'typo', pattern: API },
      { owner: 'projects', pattern: domainKey(PROJECTS) },
      { owner: 'typo-domain', pattern: PROJECTS },
    ]
    const owners = codeOwners(sampleMap(), links)
    expect(ownerOf(owners, appKey(API))).toBe('api')
    expect(ownerOf(owners, domainKey(PROJECTS))).toBe('projects')
    expect(ownerOf(owners, INVOICES)).toBe('api')
    expect([...owners.values()].some((o) => o.owner.startsWith('typo'))).toBe(false)
    expect(pathOwner(links, API)?.owner).toBe('api')
    expect(pathOwner(links, PROJECTS)?.owner).toBe('projects')

    const typo = parseCodePattern(API)
    if (!typo) throw new Error('expected a pattern')
    expect(matchCodePattern(typo, { kind: 'app', path: API })).toBe(false)
    expect(matchCodePattern(typo, { kind: 'file', path: API })).toBe(true)
  })

  it('gives routes, tables, columns and outside services the same owners from its edge slice', () => {
    const links: CodeLink<string>[] = [
      { owner: 'zprojects', pattern: domainKey(PROJECTS) },
      { owner: 'billing', pattern: domainKey(BILLING) },
      { owner: 'show', pattern: CONTROLLER },
    ]
    const map = sampleMap()
    const slice = edgeCoverageSlice(map)
    expect(slice.nodes.length).toBeLessThan(map.nodes.length)
    const full = codeOwners(map, links)
    const sliced = codeOwners(slice, links)
    for (const key of [ROUTE, BILLING_ROUTE, PROJECTS_TABLE, NAME_COLUMN, SHARED_TABLE, STRIPE]) {
      expect(sliced.get(key), key).toEqual(full.get(key))
    }
  })

  it('reads numeric owners and is deterministic whatever the order of links, nodes and edges', () => {
    const links: CodeLink<number>[] = [
      { owner: 3, pattern: appKey(API) },
      { owner: 1, pattern: domainKey(PROJECTS) },
      { owner: 2, pattern: domainKey(BILLING) },
      { owner: 4, pattern: SERVICE },
    ]
    const map = sampleMap()
    const shuffled: CodeMap = {
      ...map,
      nodes: [...map.nodes].reverse(),
      edges: [...map.edges].reverse(),
    }
    const once = Object.fromEntries(codeOwners(map, links))
    const again = Object.fromEntries(codeOwners(shuffled, [...links].reverse()))
    expect(again).toEqual(once)
    expect(Object.keys(once).sort()).toEqual(Object.keys(again).sort())
    expect(codeOwners(map, [])).toEqual(new Map())
  })
})

describe('suggestCodeLinks', () => {
  const suggested = <Owner extends string | number>(
    map: CodeMap,
    elements: readonly SuggestableElement<Owner>[],
    links: readonly CodeLink<Owner>[],
  ) => suggestCodeLinks(map, elements, links, 100).suggestions

  it('stops at the limit, says it did, and keeps the order of an unbounded walk', () => {
    const all = suggestCodeLinks(sampleMap(), elements, [], 100)
    expect(all.truncated).toBe(false)
    expect(all.suggestions).toHaveLength(3)
    const two = suggestCodeLinks(sampleMap(), elements, [], 2)
    expect(two).toEqual({ suggestions: all.suggestions.slice(0, 2), truncated: true })
    expect(suggestCodeLinks(sampleMap(), elements, [], 3).truncated).toBe(false)
    expect(suggestCodeLinks(sampleMap(), elements, [], 0)).toEqual({
      suggestions: [],
      truncated: true,
    })
  })

  it('stays linear when nothing matches: 5,000 then 20,000 domains and elements of other names', () => {
    const inputOf = (size: number) => {
      const map = sampleMap()
      const strangers: SuggestableElement<number>[] = []
      for (let i = 0; i < size; i += 1) {
        const folder = `apps/api/app/d${i}`
        map.nodes.push({ key: domainKey(folder), name: `d${i}`, kind: 'domain', path: folder })
        strangers.push({ owner: i, key: `Element_${i}`, label: `Element ${i}`, kind: 'component' })
      }
      map.header.nodeCount = map.nodes.length
      return { map, strangers }
    }
    const small = inputOf(5000)
    const large = inputOf(20_000)
    let result = suggestCodeLinks(small.map, small.strangers, [], 100)
    // No early stop can help: a quadratic loop walks every domain against every element (×16).
    const timed = growth(
      () => suggestCodeLinks(small.map, small.strangers, [], 100),
      () => {
        result = suggestCodeLinks(large.map, large.strangers, [], 100)
      },
    )
    expect(result).toEqual({ suggestions: [], truncated: false })
    expect(timed.ratio, JSON.stringify(timed)).toBeLessThan(LINEAR_RATIO_FOR_X4)
    expect(timed.large).toBeLessThan(5000)
  })

  it('stays linear on a hostile input: 5,000 then 20,000 domains and elements, all of one name', () => {
    const inputOf = (size: number) => {
      const map = sampleMap()
      const elementsOfOneName: SuggestableElement<number>[] = []
      const links: CodeLink<number>[] = []
      for (let i = 0; i < size; i += 1) {
        const folder = `apps/api/app/x${i}/shared`
        map.nodes.push({ key: domainKey(folder), name: 'shared', kind: 'domain', path: folder })
        // Every element is named after every domain, by key and by label, and half of them
        // already hold a domain of that name, which a quadratic walk would test again for each.
        elementsOfOneName.push({ owner: i, key: `Shared-${i}`, label: 'Shared', kind: 'component' })
        if (i % 2 === 0) links.push({ owner: i, pattern: domainKey(`apps/web/src/y${i}/shared`) })
      }
      map.header.nodeCount = map.nodes.length
      return { map, elementsOfOneName, links }
    }
    const small = inputOf(5000)
    const large = inputOf(20_000)
    let result = suggestCodeLinks(small.map, small.elementsOfOneName, small.links, 100)
    // Measured on a laptop: about 4 ms then 18 ms; the quadratic version took seconds at 5,000.
    const timed = growth(
      () => suggestCodeLinks(small.map, small.elementsOfOneName, small.links, 100),
      () => {
        result = suggestCodeLinks(large.map, large.elementsOfOneName, large.links, 100)
      },
    )
    expect(result.suggestions).toHaveLength(100)
    expect(result.truncated).toBe(true)
    expect(result.suggestions.every((s) => s.owner % 2 === 1 && s.reason === 'label')).toBe(true)
    expect(timed.ratio, JSON.stringify(timed)).toBeLessThan(LINEAR_RATIO_FOR_X4)
    expect(timed.large).toBeLessThan(5000)
  })

  const elements = [
    { owner: 1, key: 'api', label: 'API', kind: 'container' },
    { owner: 2, key: 'projects', label: 'Projects', kind: 'component' },
    { owner: 3, key: 'invoicing', label: 'Billing', kind: 'component' },
    { owner: 4, key: 'customer', label: 'Projects', kind: 'person' },
  ]

  it('suggests a domain by key or label, an app by a container key, in a stable order', () => {
    expect(suggested(sampleMap(), elements, [])).toEqual([
      { owner: 1, elementKey: 'api', codeKey: appKey(API), kind: 'app', reason: 'key' },
      {
        owner: 3,
        elementKey: 'invoicing',
        codeKey: domainKey(BILLING),
        kind: 'domain',
        reason: 'label',
      },
      {
        owner: 2,
        elementKey: 'projects',
        codeKey: domainKey(PROJECTS),
        kind: 'domain',
        reason: 'key',
      },
    ])
  })

  it('normalizes case and separators', () => {
    const map = sampleMap()
    const folder = `${API}/app/user-accounts`
    map.nodes.push({ key: domainKey(folder), name: 'user-accounts', kind: 'domain', path: folder })
    map.header.nodeCount += 1
    const accounts = [{ owner: 9, key: 'user_accounts', label: 'Accounts', kind: 'component' }]
    expect(suggested(map, accounts, []).map((s) => s.codeKey)).toEqual([domainKey(folder)])
  })

  it('never suggests a pattern already held, nor a second one of its name to the same element', () => {
    const held: CodeLink<number>[] = [{ owner: 3, pattern: domainKey(PROJECTS) }]
    const keys = suggested(sampleMap(), elements, held).map((s) => s.codeKey)
    expect(keys).not.toContain(domainKey(PROJECTS))

    const map = sampleMap()
    const web = 'apps/web/src/projects'
    map.nodes.push({ key: domainKey(web), name: 'projects', kind: 'domain', path: web })
    map.header.nodeCount += 1
    const own: CodeLink<number>[] = [{ owner: 2, pattern: domainKey(PROJECTS) }]
    const again = suggested(map, elements, own).filter((s) => s.owner === 2)
    expect(again).toEqual([])
  })

  it('suggests apps/api for a container api and the projects domain on the repository map', () => {
    const suggestions = suggested(
      coreloomMap(),
      [
        { owner: 1, key: 'api', label: 'API', kind: 'container' },
        { owner: 2, key: 'projects', label: 'Projects', kind: 'component' },
      ],
      [],
    )
    expect(suggestions).toContainEqual({
      owner: 1,
      elementKey: 'api',
      codeKey: 'app:apps/api',
      kind: 'app',
      reason: 'key',
    })
    expect(suggestions).toContainEqual({
      owner: 2,
      elementKey: 'projects',
      codeKey: 'domain:apps/api/app/projects',
      kind: 'domain',
      reason: 'key',
    })
  })
})
