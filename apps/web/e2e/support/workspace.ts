// The signed-in workspace every screen test starts from: the account, its feature flags, one
// project with a ready code map, and that map's code graph, all answered by the mocked API.
import type { Page } from '@playwright/test'

import {
  architecture,
  ARCHITECTURE_ID,
  codeMap,
  codeMapDetail,
  conformance,
  entityLevel,
  MAP_ID,
  overview,
  project,
  PROJECT_ID,
  projectsLevel,
  suggestions,
  texts,
  user,
} from '../fixtures/code-graph'
import { installMockApi, MockApi } from './mock-api'

export interface WorkspaceOptions {
  /** Flags on besides `code-maps` (`code-graph` for the new Code tab). */
  flags?: readonly string[]
}

const paginated = <T>(data: readonly T[]) => ({
  data,
  meta: { page: 1, perPage: 20, total: data.length, lastPage: 1 },
})

export async function openWorkspace(page: Page, options: WorkspaceOptions = {}): Promise<MockApi> {
  const api = new MockApi()
  const flags = Object.fromEntries(
    ['code-maps', ...(options.flags ?? [])].map((key) => [key, true]),
  )
  api
    .on('GET', '/auth/me', { body: { user } })
    .on('GET', '/features', { body: { flags } })
    .on('GET', `/projects/${String(PROJECT_ID)}`, { body: { project } })
    .on('GET', '/projects', { body: paginated([project]) })
    .on('GET', '/agent-configs', { body: paginated([]) })
    .on('GET', '/architectures', { body: paginated([]) })
    .on('GET', `/projects/${String(PROJECT_ID)}/code-maps/github/follow`, {
      body: { follow: null },
    })
    .on('GET', `/projects/${String(PROJECT_ID)}/code-maps`, { body: paginated([codeMap]) })
    // The old Code tab's reads, while `code-graph` is off.
    .on('GET', `/code-maps/${String(MAP_ID)}`, { body: { codeMap: codeMapDetail } })
    .on('GET', `/projects/${String(PROJECT_ID)}/code-maps/conformance`, { body: conformance })
    .on('GET', `/code-maps/${String(MAP_ID)}/suggestions`, { body: suggestions })
    // The architecture editor, and the code reviews it reads while `code-graph` is off.
    .on('GET', `/architectures/${String(ARCHITECTURE_ID)}`, { body: { architecture } })
    .on('GET', `/projects/${String(PROJECT_ID)}/code-reviews`, { body: paginated([]) })
    .on('GET', `/code-maps/${String(MAP_ID)}/graph`, { body: overview })
    .on('GET', `/code-maps/${String(MAP_ID)}/graph/texts`, { body: texts })
    .on('GET', `/code-maps/${String(MAP_ID)}/graph/nodes`, (url) => {
      const key = url.searchParams.get('key')
      if (key === projectsLevel.node?.key) return { body: projectsLevel }
      if (key === entityLevel.node?.key) return { body: entityLevel }
      const process = projectsLevel.processes.find((item) => item.key === key)
      if (process)
        return {
          body: {
            codeMapId: MAP_ID,
            node: null,
            children: [],
            processes: [process],
            edges: [],
            truncated: false,
          },
        }
      const node = overview.nodes.find((item) => item.key === key)
      if (!node)
        return {
          status: 404,
          body: { error: { message: 'No node or process of the graph has this key' } },
        }
      return {
        body: {
          codeMapId: MAP_ID,
          node,
          children: overview.nodes.filter((item) => item.parent === key),
          processes: [],
          edges: [],
          truncated: false,
        },
      }
    })
  await installMockApi(page, api)
  return api
}
