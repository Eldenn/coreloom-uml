import type { Logger } from '@adonisjs/core/logger'
import {
  appKey,
  type CodeEdge,
  type CodeMap as CodeMapValue,
  type CodeNode,
  domainKey,
} from '@coreloom-uml/codemap'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import { CodeMapSource, CodeMapStatus } from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import { storeCodeMapFile } from '#app/code-maps/services/code-map-storage'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import ComputeArchitectureDriftJob from '#app/jobs/compute-architecture-drift_job'
import { setElementCodeLinks } from '#app/model/services/element-code-links'
import { createElement } from '#app/model/services/model-writes'
import type Project from '#app/projects/models/project'
import { ON, owner } from '#tests/helpers/model-views'

/*
 * Shared steps of the architecture drift's specs: maps of an API built by hand (an application,
 * its domains with one file each, imports between them), stored as the routes store them, and an
 * owner whose model and code links the drift reads.
 */

type Client = Parameters<typeof owner>[0]

export const DRIFT_REPOSITORY = 'https://github.com/acme/shop'
const APP = 'apps/api'
export const driftFolder = (name: string) => `${APP}/app/${name}`
export const driftService = (name: string) => `${driftFolder(name)}/service.ts`

/** A map of the API: its application, the domains named with a file each, and `dependencies`. */
export function apiMap(
  domains: readonly string[],
  dependencies: [string, string][] = [],
): CodeMapValue {
  const nodes: CodeNode[] = [{ key: appKey(APP), name: 'api', path: APP, kind: 'app' }]
  const edges: CodeEdge[] = []
  const contains = (from: string, to: string) =>
    edges.push({ from, to, kind: 'contains', confidence: 'extracted' })
  for (const name of domains) {
    const domain = domainKey(driftFolder(name))
    nodes.push(
      { key: domain, name, path: driftFolder(name), kind: 'domain' },
      { key: driftService(name), name: 'service.ts', path: driftService(name), kind: 'file' },
    )
    contains(appKey(APP), domain)
    contains(domain, driftService(name))
  }
  for (const [from, to] of dependencies) {
    edges.push({
      from: driftService(from),
      to: driftService(to),
      kind: 'imports',
      confidence: 'extracted',
    })
  }
  return {
    header: {
      version: 2,
      extractor: { name: 'test', version: '1' },
      repository: DRIFT_REPOSITORY,
      branch: 'main',
      commit: 'abc1234',
      nodeCount: nodes.length,
      edgeCount: edges.length,
    },
    nodes,
    edges,
  }
}

/** The first map of the specs, then the second: payments added, orders importing billing, legacy gone. */
export const FIRST_MAP = apiMap(['orders', 'billing', 'legacy'])
export const SECOND_MAP = apiMap(['orders', 'billing', 'payments'], [['orders', 'billing']])
/** The second, plus a shipping domain. */
export const THIRD_MAP = apiMap(
  ['orders', 'billing', 'payments', 'shipping'],
  [['orders', 'billing']],
)

/** A ready map of the project, stored like an upload's. */
export async function readyMap(
  project: Project,
  map: CodeMapValue,
  { branch = 'main' as string | null, repositoryUrl = DRIFT_REPOSITORY as string | null } = {},
) {
  return CodeMap.create({
    projectId: project.id,
    userId: project.userId,
    source: CodeMapSource.Cli,
    repositoryUrl,
    branch,
    commitSha: 'abc1234',
    extractor: 'test',
    extractorVersion: '1',
    status: CodeMapStatus.Ready,
    failureReason: null,
    nodeCount: map.nodes.length,
    edgeCount: map.edges.length,
    storageKey: await storeCodeMapFile(project.id, map),
  })
}

/** Runs the drift job the way the worker does. */
export async function runDrift(codeMapId: number) {
  const job = new ComputeArchitectureDriftJob()
  job.data = { codeMapId }
  job.logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger
  await job.process()
}

async function element(
  project: Project,
  key: string,
  kind: 'container' | 'component',
  label: string,
  parentId: number | null = null,
) {
  const created = await createElement(project, { key, kind, label, parentId })
  if (!created.ok) throw new Error(`Could not create ${key}`)
  return created.value.id
}

/**
 * An owner with the drift's three flags on, a project whose model holds the API container, its
 * orders, billing and legacy components (each linked to its domain, the API to its application)
 * and an unlinked "Payments" component an agent proposed earlier (key `pay`).
 */
export async function driftSetup(client: Client, email: string) {
  const context = await owner(client, email)
  await updateFlag(FeatureFlagKey.ArchitectureAgents, ON, context.user)
  await updateFlag(FeatureFlagKey.CodeMaps, ON, context.user)
  const { project } = context
  const api = await element(project, 'api', 'container', 'API')
  const ids = {
    api,
    orders: await element(project, 'orders', 'component', 'Orders', api),
    billing: await element(project, 'billing', 'component', 'Billing', api),
    legacy: await element(project, 'legacy', 'component', 'Legacy', api),
    pay: await element(project, 'pay', 'component', 'Payments', api),
  }
  for (const [id, pattern] of [
    [ids.api, appKey(APP)],
    [ids.orders, domainKey(driftFolder('orders'))],
    [ids.billing, domainKey(driftFolder('billing'))],
    [ids.legacy, domainKey(driftFolder('legacy'))],
  ] as const) {
    const linked = await setElementCodeLinks(project, id, [pattern])
    if (!linked.ok) throw new Error(`Could not link ${pattern}`)
  }
  return { ...context, ids }
}

/** The project's code proposals, oldest first. */
export const codeProposals = (project: Project) =>
  ArchitectureProposal.query()
    .where('projectId', project.id)
    .where('origin', 'code')
    .orderBy('id', 'asc')
