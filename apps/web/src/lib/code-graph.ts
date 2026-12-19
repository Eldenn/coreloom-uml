// Query and mutation hooks for the code graph of a map (the pattern of src/lib/query.ts): the system
// and application levels, each level opened since, the texts of its modules and processes (a pass
// of the owner's model, the owner's own edits) and the code of a node, read on demand.
import {
  type QueryClient,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import * as React from 'react'

import { client, TuyauError } from '@/lib/client'
import {
  type CodeGraphLevel,
  type CodeGraphTexts,
  type LineWindow,
  type TextBatch,
  textBatches,
} from '@/lib/code-graph-view'
import { codeMapKeys } from '@/lib/code-maps'
import { MODEL_CALL, type StoredProvider } from '@/lib/llm-provider'
import { callBody } from '@/lib/llm-provider-body'

export const codeGraphKeys = {
  graph: (mapId: number) => [...codeMapKeys.detail(mapId), 'graph'] as const,
  level: (mapId: number, key: string) =>
    [...codeMapKeys.detail(mapId), 'graph', 'node', key] as const,
  texts: (mapId: number) => [...codeMapKeys.detail(mapId), 'graph', 'texts'] as const,
  /** Outside `code-maps`: the code is never kept, so nothing invalidates or refetches it. */
  source: (mapId: number, path: string, from: number | null, to: number | null) =>
    ['code-source', mapId, path, from, to] as const,
}

/** A map never changes once ready: its graph and levels are read once. */
const READ_ONCE = { staleTime: Infinity } as const

/** The shape of an opened node's key, any map and any node: `codeGraphKeys.level`. */
const NODE_KEY = codeGraphKeys.level(0, '')
const NODE_MAP_AT = codeMapKeys.detail(0).length - 1

/** Whether a query key is an opened node of the code graph, of any map. */
export function isGraphNodeKey(key: readonly unknown[]): boolean {
  if (key.length !== NODE_KEY.length) return false
  return key.every((part, index) => {
    if (index === NODE_MAP_AT) return typeof part === 'number'
    if (index === NODE_KEY.length - 1) return typeof part === 'string'
    return part === NODE_KEY[index]
  })
}

/**
 * Reads again every opened node of every map: the node names the model element whose code links
 * cover it (its badge), which a map's being read once does not follow. Called by every write of
 * the links (the element's sheet, an accepted `link_code`).
 */
export function invalidateGraphNodes(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ predicate: (query) => isGraphNodeKey(query.queryKey) })
}

/** `GET /code-maps/:id/graph`: the system and application levels. */
export function useCodeGraph(mapId: number) {
  return useQuery({
    queryKey: codeGraphKeys.graph(mapId),
    queryFn: () => client.api.codeMaps.graph.show({ params: { id: mapId } }),
    ...READ_ONCE,
  })
}

function levelQuery(mapId: number, key: string) {
  return {
    queryKey: codeGraphKeys.level(mapId, key),
    queryFn: () => client.api.codeMaps.graph.node({ params: { id: mapId }, query: { key } }),
    ...READ_ONCE,
    // One more try, then the owner is told and may retry: a level not opened is soon noticed.
    retry: 1,
  }
}

/** One node opened (`GET /code-maps/:id/graph/nodes?key=`): its whole node, children, processes. */
export function useCodeGraphNode(mapId: number, key: string | null) {
  return useQuery({ ...levelQuery(mapId, key ?? ''), enabled: key !== null })
}

/**
 * The levels opened so far, one request per node opened, each read once. A level that failed is
 * left out (the node stays closed), said in `failed`, and read again by `retry` when the owner
 * asks.
 */
export function useCodeGraphLevels(mapId: number, keys: readonly string[]) {
  const queryClient = useQueryClient()
  const { levels, statuses } = useQueries({
    queries: keys.map((key) => levelQuery(mapId, key)),
    combine: combineLevels,
  })
  const failed = keys.filter((_, index) => statuses[index] === 'error')
  return {
    levels,
    loading: keys.filter((_, index) => statuses[index] === 'pending'),
    failed,
    retry: () => {
      for (const key of failed)
        void queryClient.refetchQueries({ queryKey: codeGraphKeys.level(mapId, key), exact: true })
    },
  }
}

/**
 * Module-level, so that TanStack Query runs it again only when a level changes: `levels` keeps its
 * identity between renders, and the graph is not laid out again for nothing.
 */
function combineLevels(results: readonly { data?: CodeGraphLevel; status: string }[]) {
  return {
    levels: results.flatMap((result) => (result.data ? [result.data] : [])),
    statuses: results.map((result) => result.status),
  }
}

/** `GET /code-maps/:id/graph/texts`: the texts of the map's modules and processes, and what lacks one. */
export function useCodeGraphTexts(mapId: number) {
  return useQuery({
    queryKey: codeGraphKeys.texts(mapId),
    queryFn: () => client.api.codeMaps.graph.texts.index({ params: { id: mapId } }),
  })
}

/**
 * A pass of the owner's model on the texts that are missing or stale, one batch after the other
 * (`POST /code-maps/:id/graph/texts`, each within `CODE_TEXT_BATCH`), as the design review calls
 * its model: a failure stops the pass, so a wrong key is not repeated for each batch. The texts
 * are read again after each batch, so names appear as they are written.
 */
export function useWriteCodeGraphTexts(mapId: number) {
  const queryClient = useQueryClient()
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null)
  const mutation = useMutation({
    mutationFn: async ({
      provider,
      texts,
      locale,
    }: {
      provider: StoredProvider
      texts: CodeGraphTexts
      locale: 'en' | 'fr'
    }) => {
      const batches: TextBatch[] = textBatches(texts)
      for (const [index, batch] of batches.entries()) {
        setProgress({ done: index, total: batches.length })
        await client.api.codeMaps.graph.texts.store({
          params: { id: mapId },
          body: {
            ...callBody(provider),
            locale,
            ...(batch.modules.length ? { modules: batch.modules } : {}),
            ...(batch.processes.length ? { processes: batch.processes } : {}),
          },
          ...MODEL_CALL,
        })
        await queryClient.invalidateQueries({ queryKey: codeGraphKeys.texts(mapId) })
      }
    },
    onSettled: () => {
      setProgress(null)
      return queryClient.invalidateQueries({ queryKey: codeGraphKeys.texts(mapId) })
    },
  })
  return { ...mutation, progress }
}

/** `PATCH /code-graph-texts/:id`: the owner's own name or sentence, which no pass replaces. */
export function useUpdateCodeGraphText(mapId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, name, sentence }: { id: number; name: string; sentence: string }) =>
      client.api.codeGraphTexts.update({ params: { id }, body: { name, sentence } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: codeGraphKeys.texts(mapId) }),
  })
}

export type { CodeTarget, LineWindow } from '@/lib/code-graph-view'

/**
 * The code panel's request header (`CODE_PANEL_CLIENT_HEADER` in
 * `apps/api/app/code-maps/constants/code-map.ts`): without it the route answers 404, and a page of
 * another site cannot send it without a CORS preflight. Keep both values in step with the API's.
 */
export const CODE_PANEL_CLIENT_HEADER = { name: 'X-Coreloom-Client', value: 'web' } as const

/**
 * How long one read may take: the API gives its sandbox `CODE_SOURCE_VIEW_LIMITS.sandboxTimeoutMs`
 * (60 s), then answers `unreadable`; a little more here so that answer arrives.
 */
const SOURCE_READ_TIMEOUT_MS = 75_000

/**
 * `GET /code-maps/:id/source?path=&from=&to=`: the owner's session only, with the panel's header,
 * answered with `Cache-Control: no-store`. Never retried by the HTTP client either (`retry: 0`:
 * Ky would otherwise retry a GET answered 429): a new read is the owner's choice.
 */
export function readCodeSource(mapId: number, path: string, range: LineWindow) {
  return client.api.codeMaps.source.show({
    params: { id: mapId },
    query: { path, from: range.from, to: range.to },
    headers: { [CODE_PANEL_CLIENT_HEADER.name]: CODE_PANEL_CLIENT_HEADER.value },
    retry: 0,
    timeout: SOURCE_READ_TIMEOUT_MS,
  })
}

export type CodeSourceAnswer = Awaited<ReturnType<typeof readCodeSource>>
export type CodeSourceAbsence = NonNullable<CodeSourceAnswer['absence']>

/** Why a read failed, as the panel says it: busy and too many are answered 429 by the API. */
export type CodeSourceFailure = 'busy' | 'rate-limited' | 'other'

export function codeSourceFailure(error: unknown): CodeSourceFailure {
  if (!(error instanceof TuyauError) || error.status !== 429) return 'other'
  const body = error.response as { error?: { reason?: string } } | undefined
  return body?.error?.reason === 'busy' ? 'busy' : 'rate-limited'
}

/**
 * Lines of a file of the map, read on demand in a sandbox at the map's commit. Never kept: the
 * query is dropped as soon as nothing shows it (`gcTime: 0`, so closing the panel drops it), never
 * retried, never refetched by itself, and the app has no query persister.
 */
export function useCodeSource(mapId: number, path: string, range: LineWindow) {
  return useQuery({
    queryKey: codeGraphKeys.source(mapId, path, range.from, range.to),
    queryFn: () => readCodeSource(mapId, path, range),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
  })
}

export type { CodeGraphLevel }
