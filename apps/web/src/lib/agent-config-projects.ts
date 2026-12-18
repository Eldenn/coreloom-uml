// Which projects follow the same agent conventions, and where each one's files stand. Pure
// functions, free of the API client so they run in Node tests.

interface Standing {
  /** Null for files made outside any project. */
  project: { id: number } | null
  /** Null before the first generation. */
  impact: { stale: boolean } | null
}

/** Where one project's files stand; without a project, the only entry, never one of several. */
export function impactFor<T extends Standing>(
  impacts: readonly T[],
  projectId: number | undefined,
): T | undefined {
  if (projectId === undefined) return impacts.length === 1 ? impacts[0] : undefined
  return impacts.find(({ project }) => project?.id === projectId)
}

/** What a generation renders, as the API does: what is stale or was never made, else everything. */
export function toGenerate<T extends Pick<Standing, 'impact'>>(impacts: readonly T[]): T[] {
  const needed = impacts.filter(({ impact }) => impact === null || impact.stale)
  return needed.length > 0 ? needed : [...impacts]
}

/** The conventions a project can take: any but those it follows now. */
export function pickable<T extends { id: number }>(
  configs: readonly T[],
  currentId: number | null,
): T[] {
  return configs.filter(({ id }) => id !== currentId)
}
