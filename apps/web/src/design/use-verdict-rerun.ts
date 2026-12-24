import { useStoredProvider } from '@/lib/llm-provider'
import { useLocale, useT } from '@/lib/locale'
import { useReviewEstimate } from '@/lib/requirement-verdicts'
import { useStartVerdictRun } from '@/lib/verdict-runs'

/** Judging one requirement again, and why it cannot be asked now. */
export interface VerdictRerun {
  /** Null once it can be asked. */
  reason: string | null
  onRun: () => void
}

/** Starts a run on one requirement whose verdict is stale, under the default cap. */
export function useVerdictRerun(
  projectId: number,
  /** `wanted`: something on screen can be judged again; `held`: a run of the project is under way. */
  { wanted, held }: { wanted: boolean; held: boolean },
) {
  const t = useT()
  const { locale } = useLocale()
  const provider = useStoredProvider()
  const estimate = useReviewEstimate(projectId, wanted ? provider : null, null)
  const starter = useStartVerdictRun(projectId)
  const data = estimate.data
  const busy = held || starter.isPending

  const reasonNot = (requirementId: number): string | null => {
    if (!provider) return t.requirementVerdicts.noProvider
    if (busy) return t.aiRuns.runInProgress
    if (!data)
      return estimate.isError
        ? t.requirementVerdicts.rerunCheckFailed
        : t.requirementVerdicts.rerunChecking
    if (!data.requirementIds.includes(requirementId)) return t.requirementVerdicts.rerunNotLinked
    return null
  }
  return {
    estimate: data,
    /** What was asked to say what can be judged, when it failed: to be shown with its retry. */
    failedCheck: data === undefined && estimate.isError ? estimate : null,
    /** Why the last one could not start. */
    refused: held ? null : starter.error,
    rerunOf: (requirementId: number): VerdictRerun => ({
      reason: reasonNot(requirementId),
      onRun: () => {
        if (!provider || !data) return
        starter.mutate({
          provider,
          requirementIds: [requirementId],
          locale: locale === 'fr' ? 'fr' : 'en',
          capUsd: data.priced ? (data.defaultCapUsd ?? undefined) : undefined,
        })
      },
    }),
  }
}
