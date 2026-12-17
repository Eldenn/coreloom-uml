// The catalog as the screen reads it: its texts in the app's language, and the coding tools as
// options.
import * as React from 'react'

import { type Localized, TARGETS } from '@/lib/agent-configs'
import { TuyauError } from '@/lib/client'
import { useLocale, useT } from '@/lib/locale'

/** The sections of a configuration's page, one shown at a time (`?section=`). */
export const AGENT_CONFIG_SECTIONS = [
  'rules',
  'roles',
  'teams',
  'workflows',
  'tools',
  'skills',
  'tests',
  'projects',
  'settings',
] as const
export type AgentConfigSection = (typeof AGENT_CONFIG_SECTIONS)[number]

export const isNotFound = (error: unknown) => error instanceof TuyauError && error.status === 404

/** The catalog's text in the app's language. */
export function useLocalized() {
  const { locale } = useLocale()
  return React.useCallback((text: Localized) => text[locale], [locale])
}

/** The coding tools as checkbox cards, each saying which files it gets. */
export function useTargetOptions() {
  const t = useT()
  return TARGETS.map((target) => ({
    value: target,
    title: t.agents.targetNames[target],
    description: t.agents.targetFiles[target],
  }))
}
