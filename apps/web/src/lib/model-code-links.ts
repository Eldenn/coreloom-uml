// Links from the elements of a project's architecture model to its code (the pattern of
// src/lib/query.ts): an element's patterns and what they cover in the newest ready map, the
// applications and domains offered to link, the links suggested by name, and the one write (the
// element's whole set). Behind `architecture-agents`, `architecture-model` and `code-maps`, which
// the API enforces (404 while one is off). The suggestions the owner dismissed are kept in this
// browser, per project and per map, read and written through this module only.
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as React from 'react'

import { client, getErrorMessage, TuyauError } from '@/lib/client'
import { codeMapKeys } from '@/lib/code-maps'
import { useFeature } from '@/lib/feature-flags'
import { modelKeys } from '@/lib/model-keys'

export type CodeLinks = Awaited<ReturnType<typeof client.api.model.codeLinks.show>>
export type CodeCoverage = NonNullable<CodeLinks['coverage']>
export type CodeCandidates = Awaited<ReturnType<typeof client.api.model.codeCandidates>>
export type CodeCandidate = CodeCandidates['candidates'][number]
export type CodeLinkSuggestions = Awaited<ReturnType<typeof client.api.model.codeLinkSuggestions>>
export type CodeLinkSuggestion = CodeLinkSuggestions['suggestions'][number]

/** As many patterns as an element may hold (the API's `MODEL_CODE_LINK_LIMITS.perElement`). */
export const CODE_PATTERNS_MAX = 20

/** Whether the three flags the links need are on; off while they load. */
export function useCodeLinksEnabled(): boolean {
  const agents = useFeature('architecture-agents')
  const model = useFeature('architecture-model')
  const codeMaps = useFeature('code-maps')
  return agents && model && codeMaps
}

export const codeLinksQueryOptions = (projectId: number, elementId: number) =>
  queryOptions({
    queryKey: modelKeys.codeLinks(projectId, elementId),
    queryFn: () => client.api.model.codeLinks.show({ params: { id: projectId, elementId } }),
  })

/** `GET …/elements/:elementId/code-links`: its patterns and what they cover in the newest map. */
export function useElementCodeLinks(projectId: number, elementId: number, enabled: boolean) {
  return useQuery({ ...codeLinksQueryOptions(projectId, elementId), enabled })
}

/** `GET /projects/:id/model/code-candidates?q=`: the newest map's applications and domains. */
export function useCodeCandidates(projectId: number, query: string, enabled: boolean) {
  return useQuery({
    queryKey: modelKeys.codeCandidates(projectId, query),
    queryFn: () =>
      client.api.model.codeCandidates({
        params: { id: projectId },
        query: query === '' ? {} : { q: query },
      }),
    enabled,
    // The previous answer stays listed while the next search is read.
    placeholderData: (previous) => previous,
  })
}

/** `GET /projects/:id/model/code-link-suggestions`: links proposed by name for the newest map. */
export function useCodeLinkSuggestions(projectId: number, enabled: boolean) {
  return useQuery({
    queryKey: modelKeys.codeLinkSuggestions(projectId),
    queryFn: () => client.api.model.codeLinkSuggestions({ params: { id: projectId } }),
    enabled,
  })
}

/** A pattern the API refused (422), named when the set sent holds it. */
export class CodeLinkRefusedError extends Error {
  readonly pattern: string | null

  constructor(message: string, pattern: string | null) {
    super(message)
    this.name = 'CodeLinkRefusedError'
    this.pattern = pattern
  }
}

/**
 * Replaces an element's whole set of patterns with `change` applied to the set stored now (read
 * again first, so that a link written elsewhere meanwhile is not lost). Then reads again what a
 * link changes: the element's links, the suggestions, the candidates (`heldBy`), the model and the
 * opened nodes of the code graph (their badge).
 */
export function useUpdateCodeLinks(projectId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      elementId,
      change,
    }: {
      elementId: number
      change: (patterns: readonly string[]) => string[]
    }) => {
      const current = await queryClient.query({
        ...codeLinksQueryOptions(projectId, elementId),
        staleTime: 0,
      })
      const patterns = change(current.patterns)
      try {
        return await client.api.model.codeLinks.update({
          params: { id: projectId, elementId },
          body: { patterns },
        })
      } catch (error) {
        const refusal: unknown =
          error instanceof TuyauError && error.status === 422 ? error.response : null
        const field = refusalField(refusal, patterns)
        throw field ? new CodeLinkRefusedError(field.message, field.pattern) : error
      }
    },
    onSuccess: (links, { elementId }) => {
      queryClient.setQueryData(modelKeys.codeLinks(projectId, elementId), links)
      const mapId = links.coverage?.codeMapId
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: modelKeys.codeLinkSuggestions(projectId) }),
        queryClient.invalidateQueries({ queryKey: modelKeys.codeCandidatesAll(projectId) }),
        queryClient.invalidateQueries({ queryKey: modelKeys.project(projectId) }),
        ...(mapId === undefined
          ? []
          : [
              queryClient.invalidateQueries({
                queryKey: [...codeMapKeys.detail(mapId), 'graph', 'node'],
              }),
            ]),
      ])
    },
  })
}

/** What a refused write says: the pattern refused and why, or the API's message. */
export function codeLinksErrorMessage(
  error: unknown,
  t: { refused: (pattern: string, reason: string) => string; failed: string },
): string {
  if (error instanceof CodeLinkRefusedError)
    return error.pattern === null ? error.message : t.refused(error.pattern, error.message)
  return getErrorMessage(error, t.failed)
}

// ── Pure functions ──────────────────────────────────────────────────────────────────────────────

/** The set with `pattern` added (trimmed, once), sorted as the API answers it. */
export function addPattern(patterns: readonly string[], pattern: string): string[] {
  const added = pattern.trim()
  if (added === '' || patterns.includes(added)) return [...patterns]
  return [...patterns, added].sort()
}

/** The set without `pattern`. */
export function removePattern(patterns: readonly string[], pattern: string): string[] {
  return patterns.filter((other) => other !== pattern)
}

/**
 * The pattern a 422 of `PUT …/code-links` names (`{ error: { message, field: 'patterns.<i>' } }`)
 * in the set that was sent, and why; null for any other body (VineJS's own `errors` included).
 */
export function refusalField(
  body: unknown,
  patterns: readonly string[],
): { message: string; pattern: string | null } | null {
  if (typeof body !== 'object' || body === null) return null
  const refusal = (body as { error?: unknown }).error
  if (typeof refusal !== 'object' || refusal === null) return null
  const { message, field } = refusal as { message?: unknown; field?: unknown }
  if (typeof message !== 'string') return null
  const index = typeof field === 'string' ? /^patterns\.(\d+)$/.exec(field)?.[1] : undefined
  const pattern = index === undefined ? undefined : patterns[Number(index)]
  return { message, pattern: pattern ?? null }
}

/** A suggestion's identity within a map: its element and its code key. */
export function suggestionId(suggestion: { elementId: number; codeKey: string }): string {
  return JSON.stringify([suggestion.elementId, suggestion.codeKey])
}

/** The `localStorage` entry of the dismissed suggestions, every project and map in one. */
export const DISMISSED_STORAGE_KEY = 'model-code-suggestions-dismissed'

/** As many dismissals as are kept; the oldest go first. */
export const DISMISSED_MAX = 500

/** A dismissal: `[projectId, codeMapId, elementId, codeKey]`. */
type Dismissal = [number, number, number, string]

const isDismissal = (value: unknown): value is Dismissal =>
  Array.isArray(value) &&
  value.length === 4 &&
  Number.isInteger(value[0]) &&
  Number.isInteger(value[1]) &&
  Number.isInteger(value[2]) &&
  typeof value[3] === 'string'

/** The dismissals an entry holds, oldest first; nothing for a missing or corrupt entry. */
function readDismissals(raw: string | null): Dismissal[] {
  if (raw === null) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isDismissal) : []
  } catch {
    return []
  }
}

/** The suggestions dismissed for this project and map (`suggestionId`s). */
export function dismissedIn(raw: string | null, projectId: number, mapId: number): Set<string> {
  return new Set(
    readDismissals(raw)
      .filter(([project, map]) => project === projectId && map === mapId)
      .map(([, , elementId, codeKey]) => suggestionId({ elementId, codeKey })),
  )
}

/** The entry with one more dismissal, newest last, at most `DISMISSED_MAX`. */
export function withDismissal(
  raw: string | null,
  projectId: number,
  mapId: number,
  suggestion: { elementId: number; codeKey: string },
): string {
  const added: Dismissal = [projectId, mapId, suggestion.elementId, suggestion.codeKey]
  const same = JSON.stringify(added)
  const kept = readDismissals(raw).filter((dismissal) => JSON.stringify(dismissal) !== same)
  return JSON.stringify([...kept, added].slice(-DISMISSED_MAX))
}

/** The suggestions not dismissed. */
export function shownSuggestions<T extends { elementId: number; codeKey: string }>(
  suggestions: readonly T[],
  dismissed: ReadonlySet<string>,
): T[] {
  return suggestions.filter((suggestion) => !dismissed.has(suggestionId(suggestion)))
}

// ── The dismissed suggestions in this browser ───────────────────────────────────────────────────

const listeners = new Set<() => void>()

function readEntry(): string | null {
  try {
    return window.localStorage.getItem(DISMISSED_STORAGE_KEY)
  } catch {
    return null
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  // Another tab dismissed one.
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

/**
 * The project's suggestions for its newest map as the owner left them: without those dismissed
 * for that map (a newer map offers them again), and a function that dismisses one. Every screen
 * that lists them follows a dismissal at once.
 */
export function useShownSuggestions(projectId: number, enabled: boolean) {
  const suggestions = useCodeLinkSuggestions(projectId, enabled)
  const raw = React.useSyncExternalStore(subscribe, readEntry, () => null)
  const mapId = suggestions.data?.codeMapId ?? null
  const shown = React.useMemo(
    () =>
      mapId === null
        ? []
        : shownSuggestions(suggestions.data?.suggestions ?? [], dismissedIn(raw, projectId, mapId)),
    [raw, projectId, mapId, suggestions.data],
  )
  const dismiss = React.useCallback(
    (suggestion: CodeLinkSuggestion) => {
      if (mapId === null) return
      try {
        window.localStorage.setItem(
          DISMISSED_STORAGE_KEY,
          withDismissal(readEntry(), projectId, mapId, suggestion),
        )
      } catch {
        // A full or blocked storage: the suggestion comes back on the next visit.
      }
      for (const listener of listeners) listener()
    },
    [projectId, mapId],
  )
  return { shown, truncated: suggestions.data?.truncated ?? false, query: suggestions, dismiss }
}
