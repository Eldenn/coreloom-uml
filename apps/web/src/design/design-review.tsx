// The Review view's other groups: what the owner's own model finds in the views of each
// architecture, to mark done or ignore, then what the requirements and decisions say against
// themselves, read by the API with no model.
import type { UseQueryResult } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { Fold, type Resolution, ResolveActions, ReviewGroup } from '@/design/review-parts'
import { useRowFocus } from '@/design/use-row-focus'
import { ListState } from '@/design/view-parts'
import { WindowList } from '@/design/window-list'
import { getErrorMessage } from '@/lib/client'
import { designFindingKey } from '@/lib/design-finding-key'
import {
  type Decision,
  type DesignModelFinding,
  type DesignReview,
  type Requirement,
  type useModelDesignReview,
  useResolveDesignFinding,
} from '@/lib/design-records'
import { openFirst } from '@/lib/design-views'
import { useCoreloomI18n } from '@/lib/i18n'
import { providerCallFailure, type StoredProvider, useStoredProvider } from '@/lib/llm-provider'
import { useLocale, useT } from '@/lib/locale'
import type { DiagramList } from '@/lib/project-diagrams'
import { cn } from '@/lib/utils'
import { useProviderFailureText } from '@/llm/provider-failure'

const SEVERITY_RANK = { high: 0, medium: 1, low: 2 } as const

export type ModelDesignReview = ReturnType<typeof useModelDesignReview>

type RecordList = UseQueryResult<Requirement[]> | UseQueryResult<Decision[]>

const firstUnread = (lists: readonly RecordList[]) => lists.find((list) => list.data === undefined)

const isRecorded = (lists: readonly RecordList[]) =>
  lists.some((list) => list.data !== undefined && list.data.length > 0)

/**
 * The list to wait for, or to say failed, and whether the findings show meanwhile. Until a list is
 * read, nothing says that a finding's subject is gone, nor that no record or no view is there.
 */
function readingState(
  findings: readonly DesignModelFinding[],
  requirements: UseQueryResult<Requirement[]>,
  decisions: UseQueryResult<Decision[]>,
  diagrams: DiagramList,
) {
  const subjects = firstUnread([
    ...(findings.some((finding) => finding.decisionId !== null) ? [decisions] : []),
    ...(findings.some((finding) => finding.requirementId !== null) ? [requirements] : []),
  ])
  if (subjects) return { unread: subjects, listed: false }
  const records = [requirements, decisions]
  const unread =
    (isRecorded(records) ? undefined : firstUnread(records)) ??
    (diagrams.data === undefined ? diagrams : undefined)
  // Without the views a finding only lacks where it is: it waits for them, not for their retry.
  return { unread, listed: unread === undefined || unread.isError }
}

/** The owner's model on the views: the review, then its findings, open and most severe first. */
export function ViewFindings({
  projectId,
  findings,
  handled,
  requirements,
  decisions,
  diagrams,
  run,
}: {
  projectId: number
  findings: readonly DesignModelFinding[]
  /** Those done or ignored show too. */
  handled: boolean
  requirements: UseQueryResult<Requirement[]>
  decisions: UseQueryResult<Decision[]>
  diagrams: DiagramList
  run: ModelDesignReview
}) {
  const t = useT().design
  const provider = useStoredProvider()
  const failureText = useProviderFailureText()
  const resolve = useResolveDesignFinding(projectId)
  const { listRef, titleRef, onRowGone } = useRowFocus()

  // Only an architecture with something drawn can be read.
  const views = diagrams.data ?? []
  const drawn = views.filter((diagram) => diagram.content !== null)
  const architectureIds = [...new Set(drawn.map((diagram) => diagram.architectureId))]
  const titleOf = (architectureId: number) =>
    views.find((diagram) => diagram.architectureId === architectureId)?.architecture ?? ''
  const ready = architectureIds.length > 0 && isRecorded([requirements, decisions])
  const subjectOf = (finding: DesignModelFinding) =>
    decisions.data?.find((decision) => decision.id === finding.decisionId)?.title ??
    requirements.data?.find((requirement) => requirement.id === finding.requirementId)?.statement ??
    t.modelReviewGone
  const shown = openFirst(
    [...findings].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]),
    handled,
  )
  const { unread, listed } = readingState(shown, requirements, decisions, diagrams)
  const mark = (finding: DesignModelFinding, resolution: Resolution, index: number) => {
    resolve
      .mutateAsync({ id: finding.id, resolution })
      .then(() => {
        onRowGone(index)
      })
      .catch((error: unknown) => {
        toast.error(getErrorMessage(error, t.modelReviewResolveFailed))
      })
  }

  return (
    <ReviewGroup
      title={t.inViews}
      text={provider ? t.modelReviewText(provider.model) : t.modelReviewNoProvider}
      titleRef={titleRef}
      action={
        <StartReview
          provider={provider}
          architectureIds={architectureIds}
          ready={ready}
          run={run}
        />
      }
    >
      <p role="status" className="m-0 text-[13px] text-muted-foreground empty:absolute">
        {run.current !== null && t.modelReviewRunning(titleOf(run.current))}
        {provider && !ready && !unread && t.modelReviewNothing}
      </p>
      {run.isError && (
        <Alert variant="destructive">
          <AlertTitle>{t.modelReviewFailed}</AlertTitle>
          <AlertDescription>{failureText(providerCallFailure(run.error))}</AlertDescription>
        </Alert>
      )}
      {unread && (
        <ListState query={unread} failed={unread === diagrams ? t.diagramsFailed : undefined}>
          {() => null}
        </ListState>
      )}
      {listed &&
        (shown.length === 0 ? (
          <p className="m-0 text-[13px] text-muted-foreground">
            {findings.length === 0 ? t.modelReviewNone : t.modelReviewHandled}
          </p>
        ) : (
          <WindowList
            ref={listRef}
            aria-label={t.inViews}
            items={shown}
            getKey={(finding) => finding.id}
            estimateSize={() => 92}
            renderItem={(finding, index) => (
              <FindingRow
                finding={finding}
                subject={subjectOf(finding)}
                where={t.modelReviewWhere(
                  titleOf(finding.architectureId),
                  views.find((diagram) => diagram.id === finding.diagramId)?.title ?? null,
                )}
                busy={resolve.isPending}
                onResolve={(resolution) => {
                  mark(finding, resolution, index)
                }}
              />
            )}
          />
        ))}
    </ReviewGroup>
  )
}

/** Starts the review, or leads to the settings while no provider is set. */
function StartReview({
  provider,
  architectureIds,
  ready,
  run,
}: {
  provider: StoredProvider | null
  architectureIds: readonly number[]
  /** There is something to read, and something to read it against. */
  ready: boolean
  run: ModelDesignReview
}) {
  const t = useT().design
  const { locale } = useLocale()
  if (!provider)
    return (
      <Button variant="outline" size="sm" asChild>
        <Link to="/settings">{t.modelReviewStart}</Link>
      </Button>
    )
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={!ready || run.isPending}
      onClick={() => {
        run.mutate({ provider, architectureIds, locale: locale === 'fr' ? 'fr' : 'en' })
      }}
    >
      {run.isPending && <Spinner />}
      {t.modelReviewStart}
    </Button>
  )
}

function FindingRow({
  finding,
  subject,
  where,
  busy,
  onResolve,
}: {
  finding: DesignModelFinding
  /** The requirement or the decision it is about. */
  subject: string
  where: string
  busy: boolean
  onResolve: (resolution: Resolution) => void
}) {
  const words = useCoreloomI18n().messages.findingCard
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-1 border-b border-border-subtle px-2 py-2.5 leading-5 md:grid md:grid-cols-[10rem_minmax(0,1fr)_auto]">
      <span
        className={cn(
          'text-[13px]',
          finding.severity === 'high' ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        <span className="sr-only">{words.severityLabel(words.severity[finding.severity])}</span>
        <span aria-hidden>{words.severity[finding.severity]}</span>
      </span>
      <div className="flex min-w-0 basis-full flex-col gap-0.5">
        <p className="m-0 text-[14px] break-words text-foreground">{subject}</p>
        {/* Plain text, whole: there is nothing more to open. */}
        <p className="m-0 max-w-prose text-[13px] break-words whitespace-pre-line text-fg-secondary">
          {finding.comment}
        </p>
        <p className="m-0 text-[13px] text-muted-foreground">{where}</p>
      </div>
      <div className="-ml-2 flex flex-wrap items-center gap-1 md:-my-1 md:ml-0 md:justify-end">
        <ResolveActions
          name={subject}
          resolution={finding.resolution}
          disabled={busy}
          onResolve={onResolve}
        />
      </div>
    </div>
  )
}

/** What the records say against themselves: a line for each kind, which unfolds its records. */
export function RecordFindings({ findings }: { findings: DesignReview['findings'] }) {
  const t = useT().design
  const kinds = [...new Set(findings.map((finding) => finding.kind))]
  return (
    <ReviewGroup title={t.records} text={t.recordsText}>
      {kinds.length === 0 ? (
        <p className="m-0 text-[13px] text-muted-foreground">{t.recordsClear}</p>
      ) : (
        <div className="flex flex-col">
          {kinds.map((kind) => {
            const ofKind = findings.filter((finding) => finding.kind === kind)
            return (
              <Fold key={kind} title={t.findingGroups[kind]} count={ofKind.length}>
                <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-foreground">
                  {ofKind.map((finding) => (
                    <li key={designFindingKey(finding)} className="break-words">
                      {finding.subject}
                    </li>
                  ))}
                </ul>
              </Fold>
            )
          })}
        </div>
      )}
    </ReviewGroup>
  )
}
