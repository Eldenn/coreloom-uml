// The Rules view: what a run found in the code that no requirement states, by business module, to
// accept (each becomes a requirement) or delete, and the run that reads the code.
import type { UseQueryResult } from '@tanstack/react-query'

import { AiRunProgress } from '@/design/ai-run-progress'
import { RuleList } from '@/design/code-rule-list'
import { ReadCode } from '@/design/code-rules'
import { useRowFocus } from '@/design/use-row-focus'
import { ListState, NoRow, Note, ViewHeader } from '@/design/view-parts'
import { type AiRun, isActiveRun } from '@/lib/ai-runs'
import { useCodeMaps } from '@/lib/code-maps'
import { type RuleProposal, useRuleModules } from '@/lib/code-rule-passes'
import { useStoredProvider } from '@/lib/llm-provider'
import { useT } from '@/lib/locale'

export function RulesView({
  projectId,
  rules,
  run,
  blocked,
}: {
  projectId: number
  rules: UseQueryResult<RuleProposal[]>
  /** The newest run that read the code, if any. */
  run: AiRun | undefined
  /** The verdicts' review waits or runs: one run at a time per project. */
  blocked: boolean
}) {
  const t = useT()
  const provider = useStoredProvider()
  const focus = useRowFocus()
  // With no provider the modules are not read: the rules show under their modules' keys.
  const modules = useRuleModules(projectId, provider, null).data?.modules ?? []
  const newestCommit =
    useCodeMaps(projectId).data?.find((map) => map.status === 'ready')?.commitSha ?? null

  return (
    <section aria-label={t.codeRules.title} className="flex flex-col gap-4">
      <ViewHeader
        title={t.codeRules.title}
        description={t.codeRules.viewDescription}
        titleRef={focus.titleRef}
      >
        <ReadCode
          projectId={projectId}
          provider={provider}
          active={isActiveRun(run)}
          blocked={blocked}
          onStarted={() => {
            focus.titleRef.current?.focus()
          }}
        />
      </ViewHeader>
      {!provider && <Note>{t.codeRules.noProvider}</Note>}
      {blocked && <Note>{t.codeRules.otherRunRunning}</Note>}
      {run && <AiRunProgress run={run} label={t.codeRules.progressLabel} />}
      <ListState query={rules} failed={t.codeRules.listFailed}>
        {(all) =>
          all.length === 0 ? (
            <NoRow title={t.codeRules.empty} />
          ) : (
            <RuleList
              projectId={projectId}
              modules={modules}
              proposals={all}
              newestCommit={newestCommit}
            />
          )
        }
      </ListState>
    </section>
  )
}
