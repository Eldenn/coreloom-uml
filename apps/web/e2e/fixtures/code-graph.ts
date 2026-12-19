// What the mocked API answers in the screen tests: one signed-in account, one project with a ready
// code map, and the code graph of that map (a system of a normal size: three applications, a
// library, a worker, stores and an outside service; the API's modules; one module's level).
// Typed with the app's own types of the API's answers, so a change of shape fails `check-types`.
import type { ArchitectureDetail } from '../../src/lib/architectures'
import type { User } from '../../src/lib/client'
import type {
  CodeGraphLevel,
  CodeGraphOverview,
  CodeGraphTexts,
} from '../../src/lib/code-graph-view'
import type {
  CodeConformance,
  CodeMapDetail,
  CodeMapSuggestions,
  CodeMapSummary,
} from '../../src/lib/code-maps'
import type { Project } from '../../src/lib/projects'

export const PROJECT_ID = 7
export const MAP_ID = 41
export const COMMIT = '3f6c2a9d8e1b4c7a0f5e2d9c8b7a6f5e4d3c2b1a'

export const user: User = {
  id: 1,
  fullName: 'Ada Lovelace',
  email: 'ada@example.com',
  emailVerifiedAt: '2026-01-01T00:00:00.000Z',
  avatarUrl: null,
  managedByEnvironment: false,
  isAdmin: false,
}

export const project: Project = {
  id: PROJECT_ID,
  name: 'Coreloom UML',
  description: 'Design and code, side by side.',
  architectureCount: 0,
  agentConfigCount: 0,
  codeMapCount: 1,
  requirementCount: 0,
  decisionCount: 0,
  modelElementCount: 0,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-15T09:00:00.000Z',
}

export const codeMap: CodeMapSummary = {
  id: MAP_ID,
  projectId: PROJECT_ID,
  source: 'github',
  repositoryUrl: 'https://github.com/Eldenn/coreloom-uml',
  branch: 'main',
  commitSha: COMMIT,
  extractor: 'coreloom-extract',
  extractorVersion: '2.0.0',
  status: 'ready',
  failureReason: null,
  nodeCount: 5120,
  edgeCount: 13200,
  createdAt: '2026-12-15T09:00:00.000Z',
  updatedAt: '2026-12-15T09:02:00.000Z',
}

/** The map as the old Code tab reads it (`GET /code-maps/:id`), with what it holds. */
export const codeMapDetail: CodeMapDetail = {
  ...codeMap,
  summary: {
    folders: [
      { path: 'apps', files: 940 },
      { path: 'apps/api', files: 610 },
      { path: 'apps/web', files: 330 },
    ],
    communities: [{ id: 1, size: 420, folder: 'apps/api/app' }],
    entries: [
      {
        key: 'route:apps/api POST /projects',
        name: 'ProjectsController.store',
        kind: 'route',
        path: 'apps/api/app/projects/controllers/projects-controller.ts',
        line: 48,
      },
    ],
    counts: { files: 940, symbols: 4100, modules: 80, edges: 13200 },
  },
}

/** What the newest map finds against the diagrams: two differences, which the old tab's badge counts. */
export const conformance: CodeConformance = {
  codeMap: {
    id: MAP_ID,
    repositoryUrl: codeMap.repositoryUrl,
    branch: codeMap.branch,
    commitSha: COMMIT,
    createdAt: codeMap.createdAt,
  },
  counts: { error: 0, warning: 2 },
  diagrams: [],
  notChecked: 0,
  undocumentedProcesses: 0,
}

export const suggestions: CodeMapSuggestions = {
  codeMapId: MAP_ID,
  suggestedAt: null,
  suggestions: [],
}

export const ARCHITECTURE_ID = 90

/** An architecture of the project with one empty view, for the architecture editor. */
export const architecture: ArchitectureDetail = {
  id: ARCHITECTURE_ID,
  projectId: PROJECT_ID,
  title: 'Platform',
  description: null,
  visibility: 'private',
  modelLinked: false,
  createdAt: '2026-12-10T09:00:00.000Z',
  updatedAt: '2026-12-10T09:00:00.000Z',
  diagrams: [
    {
      id: 901,
      title: 'Components',
      kind: 'component',
      format: 'json',
      content: null,
      position: 0,
      version: 1,
      modelRevision: null,
      updatedAt: '2026-12-10T09:00:00.000Z',
    },
  ],
}

const API = 'app:apps/api'
const WEB = 'app:apps/web'
const CLI = 'app:apps/cli'
const UML = 'app:packages/uml'
const WORKER = 'system:worker:default'
const POSTGRES = 'system:postgres'
const REDIS = 'system:redis'
const STORAGE = 'system:object-storage'
const E2B = 'system:e2b'
export const PROJECTS_MODULE = 'domain:apps/api/app/projects'
const API_DOMAINS = ['architectures', 'assistant', 'auth', 'code-maps', 'model', 'projects']
const WEB_MODULES = ['apps/web/src/code-graph/', 'apps/web/src/design/', 'apps/web/src/lib/']

export const overview: CodeGraphOverview = {
  codeMapId: MAP_ID,
  nodes: [
    { key: API, kind: 'application', name: 'api', path: 'apps/api/', level: 'framework' },
    { key: CLI, kind: 'application', name: 'cli', path: 'apps/cli/', level: 'generic' },
    { key: WEB, kind: 'application', name: 'web', path: 'apps/web/', level: 'generic' },
    { key: UML, kind: 'library', name: 'uml', path: 'packages/uml/', level: 'generic' },
    { key: WORKER, kind: 'worker', name: 'Queue worker' },
    { key: POSTGRES, kind: 'store', name: 'Postgres' },
    { key: REDIS, kind: 'store', name: 'Redis' },
    { key: STORAGE, kind: 'store', name: 'Object storage' },
    { key: E2B, kind: 'service', name: 'E2B' },
    ...API_DOMAINS.map((name) => ({
      key: `domain:apps/api/app/${name}`,
      kind: 'domain' as const,
      name,
      parent: API,
      path: `apps/api/app/${name}/`,
      counts: { files: 12, routes: 4, jobs: 1, processes: 5, entities: 2 },
    })),
    ...WEB_MODULES.map((path) => ({
      key: path,
      kind: 'module' as const,
      name: path.split('/').at(-2) ?? path,
      parent: WEB,
      path,
      counts: { files: 8, routes: 0, jobs: 0, processes: 0, entities: 0 },
    })),
  ],
  edges: [
    { from: API, to: POSTGRES, kind: 'stores', count: 42 },
    { from: API, to: REDIS, kind: 'stores', count: 6 },
    { from: API, to: STORAGE, kind: 'stores', count: 4 },
    { from: API, to: UML, kind: 'uses', count: 18 },
    { from: API, to: WORKER, kind: 'runs', count: 1 },
    { from: WEB, to: UML, kind: 'uses', count: 9 },
    { from: CLI, to: UML, kind: 'uses', count: 2 },
    { from: WORKER, to: REDIS, kind: 'stores', count: 3 },
    { from: WORKER, to: E2B, kind: 'calls', count: 5 },
    { from: 'domain:apps/api/app/code-maps', to: PROJECTS_MODULE, kind: 'depends', count: 7 },
    { from: 'domain:apps/api/app/model', to: PROJECTS_MODULE, kind: 'depends', count: 3 },
    {
      from: 'domain:apps/api/app/assistant',
      to: 'domain:apps/api/app/model',
      kind: 'depends',
      count: 4,
    },
    { from: 'apps/web/src/code-graph/', to: 'apps/web/src/lib/', kind: 'depends', count: 11 },
    { from: 'apps/web/src/design/', to: 'apps/web/src/lib/', kind: 'depends', count: 6 },
  ],
  truncated: false,
}

export const STORE_ROUTE = 'route:apps/api POST /projects'

export const projectsLevel: CodeGraphLevel = {
  codeMapId: MAP_ID,
  node: {
    key: PROJECTS_MODULE,
    kind: 'domain',
    name: 'projects',
    parent: API,
    path: 'apps/api/app/projects/',
    counts: { files: 12, routes: 4, jobs: 1, processes: 5, entities: 2 },
    codeKeys: ['domain:apps/api/app/projects'],
  },
  children: [
    {
      key: 'table:apps/api projects',
      kind: 'entity',
      name: 'Project',
      parent: PROJECTS_MODULE,
      path: 'apps/api/app/projects/models/project.ts',
      line: 9,
    },
  ],
  processes: [
    {
      key: 'route:apps/api GET /projects',
      kind: 'route',
      name: 'ProjectsController.index',
      parent: PROJECTS_MODULE,
      route: { method: 'GET', path: '/projects' },
      steps: [
        {
          key: 'apps/api/app/projects/controllers/projects-controller.ts#ProjectsController.index',
          name: 'ProjectsController.index',
          depth: 0,
          path: 'apps/api/app/projects/controllers/projects-controller.ts',
          line: 21,
        },
      ],
      stepOrder: 'key',
    },
    {
      key: STORE_ROUTE,
      kind: 'route',
      name: 'ProjectsController.store',
      parent: PROJECTS_MODULE,
      route: { method: 'POST', path: '/projects' },
      steps: [
        {
          key: 'apps/api/app/projects/controllers/projects-controller.ts#ProjectsController.store',
          name: 'ProjectsController.store',
          depth: 0,
          path: 'apps/api/app/projects/controllers/projects-controller.ts',
          line: 48,
        },
        {
          key: 'apps/api/app/projects/services/project-writes.ts#createProject',
          name: 'createProject',
          depth: 1,
          path: 'apps/api/app/projects/services/project-writes.ts',
          line: 12,
        },
        {
          key: 'apps/api/app/projects/services/project-writes.ts#assertProjectName',
          name: 'assertProjectName',
          depth: 2,
          path: 'apps/api/app/projects/services/project-writes.ts',
          line: 40,
        },
        {
          key: 'apps/api/app/webhooks/services/webhook-events.ts#emitWebhookEvent',
          name: 'emitWebhookEvent',
          depth: 1,
          path: 'apps/api/app/webhooks/services/webhook-events.ts',
          line: 30,
        },
      ],
      stepOrder: 'key',
    },
  ],
  edges: [
    { from: PROJECTS_MODULE, to: POSTGRES, kind: 'stores', count: 8 },
    { from: 'table:apps/api projects', to: POSTGRES, kind: 'stores', count: 1 },
  ],
  truncated: false,
}

export const entityLevel: CodeGraphLevel = {
  codeMapId: MAP_ID,
  node: {
    key: 'table:apps/api projects',
    kind: 'entity',
    name: 'Project',
    parent: PROJECTS_MODULE,
    path: 'apps/api/app/projects/models/project.ts',
    line: 9,
    fields: [
      { key: 'table:apps/api projects.id', name: 'id', type: 'integer' },
      { key: 'table:apps/api projects.name', name: 'name', type: 'string' },
      {
        key: 'table:apps/api projects.description',
        name: 'description',
        type: 'text',
        nullable: true,
      },
    ],
  },
  children: [],
  processes: [],
  edges: [],
  truncated: false,
}

/** A sentence a model could write: Markdown and a URL, which the screen must show as they are. */
export const TRICKY_SENTENCE =
  'Keeps **projects** and <b>their</b> [architectures](https://evil.example) — see https://example.com'

export const texts: CodeGraphTexts = {
  codeMapId: MAP_ID,
  texts: [
    {
      id: 301,
      kind: 'module',
      key: PROJECTS_MODULE,
      name: 'Projects',
      sentence: TRICKY_SENTENCE,
      origin: 'model',
      stale: false,
      provider: { kind: 'anthropic', model: 'claude-sonnet-4-5' },
      updatedAt: '2026-12-15T10:00:00.000Z',
      element: null,
    },
    {
      id: 302,
      kind: 'process',
      key: STORE_ROUTE,
      name: 'Create a project',
      sentence: 'Creates a project for the signed-in account and tells its webhooks.',
      origin: 'model',
      stale: true,
      provider: { kind: 'anthropic', model: 'claude-sonnet-4-5' },
      updatedAt: '2026-12-15T10:00:00.000Z',
      element: null,
    },
  ],
  missing: {
    modules: API_DOMAINS.filter((name) => name !== 'projects').map(
      (name) => `domain:apps/api/app/${name}`,
    ),
    processes: ['route:apps/api GET /projects'],
  },
}
