// The admin's background jobs (`GET /admin/jobs`): what runs, waits or just ended, shown in the
// header. A screen that queues a job calls `jobLaunched()`, which reloads the list at once and
// opens the header's panel, so the job is seen from its start rather than through a toast only.
// When a job seen running or waiting ends, what it changed is read again (`refreshedBy`).
import { useQuery } from '@tanstack/react-query'
import * as React from 'react'

import { toolKeys } from '@/lib/agent-tools'
import { aiRunKeys, codeRuleProposalKeys } from '@/lib/ai-runs'
import { proposalKeys } from '@/lib/architecture-proposals'
import { assistantKeys } from '@/lib/assistant'
import { client } from '@/lib/client'
import { codeMapKeys } from '@/lib/code-maps'
import { designRecordKeys } from '@/lib/design-records'
import { githubKeys } from '@/lib/github'
import { projectKeys } from '@/lib/projects'
import { queryClient } from '@/lib/query'
import { requirementReviewKeys } from '@/lib/requirement-verdict-keys'
import { skillKeys, skillSourceKeys } from '@/lib/skills'
import { watchKeys } from '@/lib/watch'
import { webhookKeys } from '@/lib/webhooks'
import { endedJobs, isBusy } from '@/queue-jobs/job-tasks'

export type QueueJobs = Awaited<ReturnType<typeof client.api.admin.jobs.index>>
export type QueueJob = QueueJobs['jobs'][number]

export const queueJobsKey = ['admin', 'jobs'] as const

/** While a job runs or waits, the list is read again this often; otherwise rarely (the weekly run). */
const BUSY_POLL_MS = 2_000
const IDLE_POLL_MS = 30_000

/** What each job changes, read again once it ends (the screens open on it refetch at once). */
export function refreshedBy(name: string): readonly (readonly unknown[])[] {
  switch (name) {
    case 'RefreshSkillsJob':
    case 'CaptureSkillVersionJob':
      return [skillKeys.all, skillSourceKeys.all]
    case 'ScanSkillVersionJob':
      return [skillKeys.all]
    case 'ClassifySkillTopicsJob':
      return [skillKeys.all, watchKeys.all]
    case 'RefreshWatchJob':
      return [watchKeys.all]
    case 'RefreshToolsJob':
      return [toolKeys.all]
    case 'ImportGithubCodeMapJob':
    case 'FollowGithubPushJob':
      return [codeMapKeys.all, projectKeys.all, githubKeys.follows]
    case 'PruneAssistantSandboxesJob':
      return [assistantKeys.all]
    // Each attempt changes a delivery log, and its endpoint's failures in a row (or disables it).
    case 'DeliverWebhookJob':
    case 'PruneWebhookDeliveriesJob':
      return [webhookKeys.all]
    // A drift stores a code proposal, or supersedes the older one of its branch.
    case 'ComputeArchitectureDriftJob':
      return [proposalKeys.all]
    // A run stores proposed rules module after module, and its own state.
    case 'ProposeCodeRulesJob':
      return [aiRunKeys.all, codeRuleProposalKeys.all]
    // A run stores verdicts one requirement after the other; the estimate, the links' panel and
    // the design review read them.
    case 'JudgeRequirementsJob':
      return [aiRunKeys.all, requirementReviewKeys.root, designRecordKeys.allDecisions]
    default:
      return []
  }
}

async function readJobs(): Promise<QueueJobs> {
  const before = queryClient.getQueryData<QueueJobs>(queueJobsKey)
  const after = await client.api.admin.jobs.index({})
  const keys = new Set(endedJobs(before, after).flatMap(refreshedBy))
  for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey })
  return after
}

export function useQueueJobs(enabled: boolean) {
  return useQuery({
    queryKey: queueJobsKey,
    queryFn: readJobs,
    enabled,
    refetchInterval: (query) => (query.state.data?.jobs.some(isBusy) ? BUSY_POLL_MS : IDLE_POLL_MS),
  })
}

// The panel's open state, shared between the header that shows it and the screens that launch jobs.
let open = false
const listeners = new Set<() => void>()

function setJobsPanelOpen(next: boolean) {
  open = next
  for (const listener of listeners) listener()
}

export function useJobsPanel() {
  const isOpen = React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => open,
  )
  return [isOpen, setJobsPanelOpen] as const
}

/** A job was just queued: show it now. */
export function jobLaunched() {
  void queryClient.invalidateQueries({ queryKey: queueJobsKey })
  setJobsPanelOpen(true)
}
