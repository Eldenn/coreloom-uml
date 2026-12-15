// The tabs of a project's page, and which one shows for a requested `?tab=`: a tab behind a
// feature flag falls back to the architectures while its flag is off (or still loading).

export const PROJECT_TABS = [
  'architectures',
  'agents',
  'code',
  'design',
  'model',
  'settings',
] as const
export type ProjectTab = (typeof PROJECT_TABS)[number]

export function isProjectTab(tab: string): tab is ProjectTab {
  return (PROJECT_TABS as readonly string[]).includes(tab)
}

/** The flags the tabs are behind, as `useFeature` reads them. */
export interface ProjectTabFlags {
  codeMaps: boolean
  designRecords: boolean
  architectureModel: boolean
  /** `architecture-agents`: the project's settings (its webhooks). */
  settings: boolean
}

const FLAG_OF = {
  code: 'codeMaps',
  design: 'designRecords',
  model: 'architectureModel',
  settings: 'settings',
} as const satisfies Partial<Record<ProjectTab, keyof ProjectTabFlags>>

/** Whether a tab can be shown: those behind a flag only while it is on. */
export function tabShown(tab: ProjectTab, flags: ProjectTabFlags): boolean {
  return tab in FLAG_OF ? flags[FLAG_OF[tab as keyof typeof FLAG_OF]] : true
}

/** The tab shown for the one requested: the architectures when it is hidden. */
export function visibleTab(requested: ProjectTab, flags: ProjectTabFlags): ProjectTab {
  return tabShown(requested, flags) ? requested : 'architectures'
}
