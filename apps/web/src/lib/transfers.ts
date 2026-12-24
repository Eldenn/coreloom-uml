// Export and import of the account's design work as one file (the pattern of src/lib/query.ts).
import { useMutation, useQueryClient } from '@tanstack/react-query'

import { client } from '@/lib/client'

export type Bundle = Awaited<ReturnType<typeof client.api.exports.store>>
export type ImportResult = Awaited<ReturnType<typeof client.api.imports.store>>['imported']

/** The lists of an export file an item is picked from. */
export const BUNDLE_KINDS = [
  'projects',
  'architectures',
  'agentConfigs',
  'workflowTemplates',
] as const
export type BundleKind = (typeof BUNDLE_KINDS)[number]
/** Which items are kept, by their place in each list. */
export type Picked = Record<BundleKind, boolean[]>

/** Largest file the API takes, as `TRANSFER_LIMITS.uploadSize` says. */
export const TRANSFER_MAX_BYTES = 20 * 1024 * 1024

/** Everything the account holds, as an export file; cut down in the browser before it is saved. */
export function useExportBundle() {
  return useMutation({ mutationFn: () => client.api.exports.store({ body: {} }) })
}

type ImportBody = Parameters<typeof client.api.imports.store>[0]['body']

/** Sends a file's content as the multipart `file` the API reads (see `uploadBody` in code-maps). */
export function useImportBundle() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (bundle: Bundle) => {
      const file = new File([JSON.stringify(bundle)], 'export.json', { type: 'application/json' })
      const body = { file } as unknown as ImportBody
      return (await client.api.imports.store({ body })).imported
    },
    // New projects, architectures, conventions and templates: every list is out of date.
    onSuccess: () => queryClient.invalidateQueries(),
  })
}

/**
 * A chosen file as an export file, or null when it is not one. Only what the picker reads is
 * checked here: the API checks the whole file when it is imported. An older file has no
 * `workflowTemplates`: it holds none.
 */
export async function readBundleFile(file: File): Promise<Bundle | null> {
  try {
    const read = JSON.parse(await file.text()) as Partial<Bundle> | null
    const value = { workflowTemplates: [], ...read }
    const lists = BUNDLE_KINDS.every((kind) => Array.isArray(value[kind]))
    return value.format === 'coreloom-uml-export' && lists ? (value as Bundle) : null
  } catch {
    return null
  }
}

export function pickAll(bundle: Bundle, picked = true): Picked {
  return {
    projects: bundle.projects.map(() => picked),
    architectures: bundle.architectures.map(() => picked),
    agentConfigs: bundle.agentConfigs.map(() => picked),
    workflowTemplates: bundle.workflowTemplates.map(() => picked),
  }
}

/** Which of the file's conventions a kept project follows: they come with it, ticked or not. */
export function followedConfigs(bundle: Bundle, picked: Picked): boolean[] {
  const refs = bundle.projects
    .filter((_, index) => picked.projects[index])
    .map((project) => project.agentConfigRef ?? null)
  return bundle.agentConfigs.map(({ ref }) => ref !== undefined && refs.includes(ref))
}

/** The file with only the items kept. */
export function pickBundle(bundle: Bundle, picked: Picked): Bundle {
  const followed = followedConfigs(bundle, picked)
  return {
    ...bundle,
    projects: bundle.projects.filter((_, index) => picked.projects[index]),
    architectures: bundle.architectures.filter((_, index) => picked.architectures[index]),
    agentConfigs: bundle.agentConfigs.filter(
      (_, index) => followed[index] || picked.agentConfigs[index],
    ),
    workflowTemplates: bundle.workflowTemplates.filter(
      (_, index) => picked.workflowTemplates[index],
    ),
  }
}
