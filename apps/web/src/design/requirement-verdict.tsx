// One requirement's verdict: what the owner's model says of the code, with its evidence, to mark
// done or dismiss, and to ask again once it is stale.
import { RotateCcwIcon } from 'lucide-react'
import * as React from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FindingCard } from '@/components/ui/finding-card'
import { toast } from '@/components/ui/sonner'
import type { VerdictRerun } from '@/design/use-verdict-rerun'
import { getErrorMessage } from '@/lib/client'
import { useLocale, useT } from '@/lib/locale'
import {
  evidencePlace,
  shortCommit,
  VERDICT_STATUS,
  verdictComment,
} from '@/lib/requirement-review'
import { type RequirementVerdict as Verdict, useResolveVerdict } from '@/lib/requirement-verdicts'

export function RequirementVerdict({
  projectId,
  verdict,
  title,
  statement,
  rerun,
}: {
  projectId: number
  verdict: Verdict
  title: string
  /** The requirement judged. */
  statement: string
  /** Judging it again, once it is stale. */
  rerun: VerdictRerun
}) {
  const t = useT().requirementVerdicts
  const { locale } = useLocale()
  const resolve = useResolveVerdict(projectId)
  const reasonId = React.useId()
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
    new Date(verdict.updatedAt),
  )
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
        {verdict.stale && (
          <>
            <Badge variant="warning">{t.stale}</Badge>
            <span>{t.staleText}</span>
          </>
        )}
        <span>{t.verdictOf(verdict.provider.model, date, shortCommit(verdict.commit))}</span>
        {verdict.stale && (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={rerun.reason !== null}
            aria-label={t.rerunOf(statement)}
            aria-describedby={rerun.reason === null ? undefined : reasonId}
            onClick={rerun.onRun}
          >
            <RotateCcwIcon aria-hidden /> {t.rerun}
          </Button>
        )}
      </div>
      {verdict.stale && rerun.reason !== null && (
        <p id={reasonId} className="m-0 text-[13px] text-muted-foreground">
          {rerun.reason}
        </p>
      )}
      <FindingCard
        title={title}
        status={VERDICT_STATUS[verdict.verdict]}
        statusLabel={t.verdictValues[verdict.verdict]}
        comment={verdictComment(verdict.comment, verdict.missing, t.missingTitle)}
        evidence={verdict.evidence.map((item) => ({
          path: evidencePlace(item),
          ...(item.url ? { href: item.url } : {}),
        }))}
        resolution={verdict.resolution}
        disabled={resolve.isPending}
        onResolutionChange={(resolution) => {
          resolve.mutate(
            { id: verdict.id, resolution },
            {
              onError: (error) => {
                toast.error(getErrorMessage(error, t.resolveFailed))
              },
            },
          )
        }}
      />
      {/* The comment is plain text (never linked): a third party may have steered it. */}
      <p className="m-0 text-[12px] text-muted-foreground">{t.opinion}</p>
    </div>
  )
}
