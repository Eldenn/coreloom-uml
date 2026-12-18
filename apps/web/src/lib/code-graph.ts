// Query and mutation hooks for the code graph of a map (the pattern of src/lib/query.ts): the system
// and application levels, each level opened since, the texts of its modules and processes (a pass
// of the owner's model, the owner's own edits) and the code of a node, read on demand.
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import * as React from 'react'

import { client } from '@/lib/client'
import {
  type CodeGraphLevel,
  type CodeGraphTexts,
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
  }
}

/** One node opened (`GET /code-maps/:id/graph/nodes?key=`): its whole node, children, processes. */
export function useCodeGraphNode(mapId: number, key: string | null) {
  return useQuery({ ...levelQuery(mapId, key ?? ''), enabled: key !== null })
}

/**
 * The levels opened so far, one request per node opened, each read once. A level that failed is
 * left out (the node stays closed) and said in `failed`.
 */
export function useCodeGraphLevels(mapId: number, keys: readonly string[]) {
  const { levels, statuses } = useQueries({
    queries: keys.map((key) => levelQuery(mapId, key)),
    combine: combineLevels,
  })
  return {
    levels,
    loading: keys.filter((_, index) => statuses[index] === 'pending'),
    failed: keys.filter((_, index) => statuses[index] === 'error'),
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

/**
 * Why a file has no text in the code panel's answer: `SourceViewAbsence` of the API
 * (`apps/api/app/code-maps/services/code-source-view.ts` on feat/code-tab-api).
 */
export type CodeSourceAbsence =
  'no_repository' | 'no_commit' | 'unreadable' | 'not_text' | 'too_large' | 'out_of_range'

/**
 * `GET /code-maps/:id/source`, as `CodeSourceViewOutput` of feat/code-tab-api answers it: the
 * file's text (whole, or the lines asked for, `from`–`to` inclusive), or why it has none.
 */
export type CodeSourceAnswer = { codeMapId: number; path: string; commitSha: string | null } & (
  | { text: string; from: number; to: number; lineCount: number; absence: null }
  | { text: null; absence: CodeSourceAbsence }
)

/** Lines of one range at most (`CODE_SOURCE_VIEW_LIMITS.lines` of the API). */
export const CODE_SOURCE_RANGE_MAX = 500

/** Lines read around a line: a few before it, the rest after, well within one range. */
const LINES_BEFORE = 10
const LINES_SHOWN = 200

/** A file of the map, and the line a node starts at in it. */
export interface CodeTarget {
  path: string
  line?: number
}

/** The range read for a target: around its line, else the whole file. */
export function sourceRequest(target: CodeTarget) {
  if (!target.line) return { path: target.path, from: null, to: null }
  const from = Math.max(1, target.line - LINES_BEFORE)
  return { path: target.path, from, to: from + Math.min(LINES_SHOWN, CODE_SOURCE_RANGE_MAX) - 1 }
}

/**
 * `GET /code-maps/:id/source?path=&from=&to=`: the owner's session only, answered with
 * `Cache-Control: no-store`. Null: this build cannot read it yet.
 *
 * TODO(#223, merge of feat/code-tab-api): the route (`code_maps.source.show`) is not in this
 * branch's Tuyau registry yet. At the merge, replace the body with
 *   `client.api.codeMaps.source.show({ params: { id: mapId }, query: { path, ...(from === null
 *   ? {} : { from, to }) } })`,
 * derive `CodeSourceAnswer` from it and drop the null (and `code.reasons.unavailable` in
 * messages.ts). Until then no code is read and the panel says so.
 */
function readCodeSource(
  _mapId: number,
  _path: string,
  _from: number | null,
  _to: number | null,
): Promise<CodeSourceAnswer | null> {
  return Promise.resolve(null)
}

/**
 * The code of a file of the map, read on demand in a sandbox at the map's commit. Never kept: the
 * query is dropped as soon as nothing shows it (`gcTime: 0`), never retried and never persisted.
 */
export function useCodeSource(
  mapId: number,
  request: { path: string; from: number | null; to: number | null } | null,
) {
  return useQuery({
    queryKey: codeGraphKeys.source(
      mapId,
      request?.path ?? '',
      request?.from ?? null,
      request?.to ?? null,
    ),
    queryFn: () =>
      readCodeSource(mapId, request?.path ?? '', request?.from ?? null, request?.to ?? null),
    enabled: request !== null,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
}

export type { CodeGraphLevel }
