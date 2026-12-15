// Autosave for the diagrams of one architecture: keeps each view's text while it's edited, and
// saves the diagram it reads (UML JSON) a moment after the last change, with the version it was
// based on so a save from another tab is never overwritten silently (RM-16). A view linked to the
// project's architecture model also sends the model revision its text was read at, so that a name
// changed in the model since is not written back over (`model-revision.ts`).
import type { UmlParseResult, UmlSpec } from '@coreloom-uml/uml'
import { useQueryClient } from '@tanstack/react-query'
import * as React from 'react'

import {
  canWrite,
  DIAGRAM_TEMPLATES,
  type DiagramFormat,
  writeDiagram,
} from '@/components/diagram-editor'
import type { SaveState } from '@/components/ui/save-status'
import {
  type ArchitectureDetail,
  architectureKeys,
  type Diagram,
  useSaveDiagram,
} from '@/lib/architectures'
import type { FlushResult } from '@/lib/assistant-changes'
import { TuyauError } from '@/lib/client'
import { startingText } from '@/lib/diagram-start'
import { afterLinkedSave } from '@/lib/model-revision'

/** Quiet time after the last change before the changes are saved. */
const AUTOSAVE_DELAY_MS = 1200

interface Draft {
  value: string
  format: DiagramFormat
}

interface Pending {
  content: UmlSpec
  format: DiagramFormat
}

/**
 * The text a diagram opens with: its saved content, else its starting text (the template for its
 * kind, or an empty view in an architecture linked to the model: `startingText`).
 */
function initialDraft(
  diagram: Diagram,
  { modelLinked }: Pick<ArchitectureDetail, 'modelLinked'>,
): Draft {
  if (diagram.content) {
    const spec = diagram.content
    const format: DiagramFormat = canWrite(spec.kind, diagram.format) ? diagram.format : 'json'
    return { value: writeDiagram(spec, format), format }
  }
  return startingText(diagram.kind, modelLinked, DIAGRAM_TEMPLATES)
}

function isConflict(error: unknown) {
  return error instanceof TuyauError && error.status === 409
}

/** `afterSaving` ran nothing: a pending change of a view could not be saved first. */
export class UnsavedViewsError extends Error {
  constructor() {
    super('The pending changes of the views could not be saved first')
    this.name = 'UnsavedViewsError'
  }
}

/** Runs tasks one at a time, so a view's flush waits for a save already on its way. */
function useSaveQueue() {
  const queue = React.useRef<Promise<unknown>>(Promise.resolve())
  return React.useCallback(<T>(task: () => Promise<T>) => {
    const run = queue.current.then(task)
    // A task that fails must not stop the saves queued after it.
    queue.current = run.catch(() => undefined)
    return run
  }, [])
}

/** The view in conflict, mirrored in a ref for calls made from an older render. */
function useConflict() {
  const [conflictId, setConflictId] = React.useState<number | null>(null)
  const conflict = React.useRef<number | null>(null)
  const markConflict = React.useCallback((diagramId: number | null) => {
    conflict.current = diagramId
    setConflictId(diagramId)
  }, [])
  return { conflictId, conflict, markConflict }
}

/** The drafts without those of `ids`: those views show the server's copy again. */
const withoutDrafts =
  (ids: readonly number[]) =>
  <D>(all: Record<number, D>): Record<number, D> =>
    Object.fromEntries(Object.entries(all).filter(([id]) => !ids.includes(Number(id))))

/**
 * The architecture in the query cache: a view's cached copy (its `version` moves with every save),
 * and a new read of it, joining the read a write's own invalidation started if one is on its way.
 */
function useCachedArchitecture(architectureId: number) {
  const queryClient = useQueryClient()
  return React.useMemo(() => {
    const queryKey = architectureKeys.detail(architectureId)
    return {
      diagram: (diagramId: number) =>
        queryClient
          .getQueryData<ArchitectureDetail>(queryKey)
          ?.diagrams.find((d) => d.id === diagramId),
      reread: () => queryClient.refetchQueries({ queryKey }, { cancelRefetch: false }),
    }
  }, [queryClient, architectureId])
}

export function useDiagramAutosave(architecture: ArchitectureDetail) {
  const save = useSaveDiagram(architecture.id)
  const [drafts, setDrafts] = React.useState<Record<number, Draft>>({})
  const [state, setState] = React.useState<SaveState>('saved')
  const [savedAt, setSavedAt] = React.useState<Date>()
  const { conflictId, conflict, markConflict } = useConflict()
  const pending = React.useRef(new Map<number, Pending>())
  /**
   * The model revision each edited view's text was read at, kept while its draft lives: the cached
   * copy's revision moves when a write of the model elsewhere refetches it, the text does not.
   */
  const basedOn = React.useRef(new Map<number, number | null>())
  /** Views whose text does not read as a diagram: kept as a draft, never saved. */
  const unreadable = React.useRef(new Set<number>())
  const cached = useCachedArchitecture(architecture.id)

  const draftOf = (diagram: Diagram) => drafts[diagram.id] ?? initialDraft(diagram, architecture)
  const enqueue = useSaveQueue()

  /** Saves one view's pending change; a change dropped meanwhile (`reset`) is never sent. */
  const saveChange = React.useCallback(
    async (diagramId: number, change: Pending, force: boolean) => {
      if (pending.current.get(diagramId) !== change) return
      const current = cached.diagram(diagramId)
      if (!current) {
        pending.current.delete(diagramId)
        return
      }
      const modelRevision = basedOn.current.has(diagramId)
        ? basedOn.current.get(diagramId)
        : current.modelRevision
      const { diagram } = await save.mutateAsync({
        diagramId,
        content: change.content,
        format: change.format,
        version: current.version,
        force,
        ...(modelRevision === null || modelRevision === undefined ? {} : { modelRevision }),
      })
      const newerPending = pending.current.get(diagramId) !== change
      if (!newerPending) pending.current.delete(diagramId)
      if (diagram.modelRevision === null) return
      const next = afterLinkedSave({ sent: change.content, answered: diagram, newerPending })
      if (next.action === 'rebase') basedOn.current.set(diagramId, next.base)
      if (next.action === 'reload') {
        // The model kept newer names: the editor shows the view as the API answered it.
        basedOn.current.delete(diagramId)
        setDrafts(({ [diagramId]: _dropped, ...rest }) => rest)
      }
    },
    [save, cached],
  )

  const saved = React.useCallback(() => {
    setSavedAt(new Date())
    setState(pending.current.size ? 'unsaved' : 'saved')
  }, [])

  /** Saves every pending change in turn; false at the first that fails (or meets a conflict). */
  const saveAll = React.useCallback(
    async (force: boolean) => {
      setState('saving')
      for (const [diagramId, change] of [...pending.current]) {
        try {
          await saveChange(diagramId, change, force)
        } catch (error) {
          if (isConflict(error)) markConflict(diagramId)
          setState('error')
          return false
        }
      }
      markConflict(null)
      saved()
      return true
    },
    [saveChange, markConflict, saved],
  )

  const flush = React.useCallback(
    (force = false) => enqueue(() => saveAll(force)),
    [enqueue, saveAll],
  )

  /**
   * Saves every pending change, then runs `task` (a model write that rewrites views), every save
   * held back until it settles (`UnsavedViewsError`, nothing run, when a save failed); once the
   * architecture is read again, the views it rewrote show the server's copy unless edited since.
   */
  const afterSaving = <T extends { views: readonly { id: number }[] }>(task: () => Promise<T>) =>
    enqueue(async () => {
      if (!(await saveAll(false))) throw new UnsavedViewsError()
      const result = await task()
      if (result.views.length > 0) await cached.reread()
      const rewritten = result.views.map((view) => view.id).filter((id) => !pending.current.has(id))
      for (const diagramId of rewritten) basedOn.current.delete(diagramId)
      setDrafts(withoutDrafts(rewritten))
      return result
    })

  /**
   * Saves only this view's pending change: `failed` when that save failed or met a conflict,
   * `unreadable` (nothing saved) when the view's text does not read as a diagram.
   */
  const flushDiagram = (diagramId: number) =>
    enqueue(async (): Promise<FlushResult> => {
      if (unreadable.current.has(diagramId)) return 'unreadable'
      const change = pending.current.get(diagramId)
      if (!change) return 'saved'
      try {
        await saveChange(diagramId, change, false)
      } catch (error) {
        if (isConflict(error)) markConflict(diagramId)
        setState('error')
        return 'failed'
      }
      // Another view's conflict stays on screen until it is settled.
      if (conflict.current === null || conflict.current === diagramId) {
        markConflict(null)
        saved()
      }
      return 'saved'
    })

  React.useEffect(() => {
    if (state !== 'unsaved') return
    const timer = setTimeout(() => void flush(), AUTOSAVE_DELAY_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [state, drafts, flush])

  const onDiagramChange = (
    diagram: Diagram,
    value: string,
    result: UmlParseResult,
    format: DiagramFormat,
  ) => {
    setDrafts((all) => ({ ...all, [diagram.id]: { value, format } }))
    // The first edit of a view: its text is the cached copy, read at the cached revision.
    if (!basedOn.current.has(diagram.id)) basedOn.current.set(diagram.id, diagram.modelRevision)
    // Text that can't be read yet stays a draft; the last good diagram stays saved.
    if (!result.diagram || result.problems.some((p) => p.severity === 'error')) {
      unreadable.current.add(diagram.id)
      return
    }
    unreadable.current.delete(diagram.id)
    const unchanged =
      JSON.stringify(result.diagram) === JSON.stringify(diagram.content) &&
      format === diagram.format
    if (unchanged) return
    pending.current.set(diagram.id, { content: result.diagram, format })
    if (conflict.current === null) setState('unsaved')
  }

  /**
   * Drops the local edits of a diagram, to show the copy saved elsewhere; other views keep theirs,
   * and their conflict if they have one.
   */
  const discard = (diagramId: number) => {
    pending.current.delete(diagramId)
    unreadable.current.delete(diagramId)
    basedOn.current.delete(diagramId)
    setDrafts(({ [diagramId]: _dropped, ...rest }) => rest)
    if (conflict.current !== null && conflict.current !== diagramId) return
    markConflict(null)
    setState(pending.current.size ? 'unsaved' : 'saved')
  }

  return {
    draftOf,
    onDiagramChange,
    state,
    savedAt,
    conflictId,
    retry: () => void flush(),
    overwrite: () => void flush(true),
    discard,
    flushDiagram,
    /** Runs `task` with every save held back until it settles. */
    exclusive: enqueue,
    afterSaving,
    /** After an assistant change: the editor reads the server's copy of that view again. */
    reset: discard,
  }
}
