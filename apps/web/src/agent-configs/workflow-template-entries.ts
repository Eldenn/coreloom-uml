// The workflow templates as the screens list them: the owner's and the ready-made ones alike.
import * as React from 'react'

import { useLocalized } from '@/agent-configs/catalog'
import { type ReadyTemplate, useWorkflowTemplates } from '@/lib/agent-workflows'
import type { WorkflowGraph } from '@/lib/workflow-graph'

export interface TemplateEntry {
  key: string
  name: string
  hint: string
  graph: WorkflowGraph
  roles: { slug: string; name: string }[]
  teams: { slug: string; name: string }[]
  /** The method a ready-made one is inspired by. */
  source: ReadyTemplate['source']
  /** What the API starts a workflow from. */
  start: { template: string } | { templateId: number }
}

/** Every template in the app's language, the owner's first. */
export function useTemplateEntries() {
  const localized = useLocalized()
  const { data, isPending, isError } = useWorkflowTemplates(true)
  const entries = React.useMemo<TemplateEntry[]>(() => {
    if (!data) return []
    const own = data.own.map(({ id, name, description, graph, roles, teams }) => ({
      key: `own-${id}`,
      name,
      hint: description,
      graph,
      roles,
      teams,
      source: null,
      start: { templateId: id },
    }))
    const ready = data.templates.map(({ slug, label, hint, graph, roles, source }) => ({
      key: slug,
      name: localized(label),
      hint: localized(hint),
      graph,
      roles,
      teams: [],
      source,
      start: { template: slug },
    }))
    return [...own, ...ready]
  }, [data, localized])
  return { entries, isPending, isError }
}
