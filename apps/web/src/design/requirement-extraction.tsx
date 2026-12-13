// "Extract from a document", on a project's Design tab (behind `requirement-extraction`): the
// owner picks a specification, this browser reads its text and sends it part by part to their
// own model, which proposes the requirements it states. Each proposal is accepted (created
// through the usual route) or dismissed; nothing of the document is kept once the dialog closes.
import { Link } from '@tanstack/react-router'
import { CheckIcon, FileTextIcon, TriangleAlertIcon, XIcon } from 'lucide-react'
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { FileUpload } from '@/components/ui/file-upload'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@/components/ui/item'
import { Progress } from '@/components/ui/progress'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { getErrorMessage, TuyauError } from '@/lib/client'
import {
  DESIGN_LIMITS,
  useExtractRequirements,
  useRequirements,
  useSaveRequirement,
} from '@/lib/design-records'
import { type DocumentProblem, readDocumentText } from '@/lib/document-text'
import { useFeature } from '@/lib/feature-flags'
import {
  type ProviderCallFailure,
  providerCallFailure,
  type StoredProvider,
  useStoredProvider,
} from '@/lib/llm-provider'
import { useLocale, useT } from '@/lib/locale'
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_MAX_LENGTH,
  documentName,
  documentParts,
  mergeProposals,
  proposalRisks,
  REQUIREMENT_EXTRACTION_LIMITS,
  type RequirementProposal,
  retryAfterMs,
  statementKey,
} from '@/lib/requirement-extraction'
import { useProviderFailureText } from '@/llm/provider-failure'

/** Waits after a 429 before one part is given up. */
const RATE_LIMIT_WAITS = 3

type Outcome =
  { kind: 'done' } | { kind: 'stopped' } | { kind: 'failed'; failure: ProviderCallFailure }

/** Where the document stands: picked and read, sent part by part, then ended. */
type Stage =
  | { step: 'pick' }
  | { step: 'reading' }
  | { step: 'problem'; problem: DocumentProblem }
  | { step: 'ready'; name: string | null; parts: string[]; length: number }
  | { step: 'running'; part: number; count: number; waitSeconds: number | null }
  | { step: 'ended'; read: number; count: number; outcome: Outcome }

/** A document read and cut, ready to send. */
interface DocumentToSend {
  name: string | null
  parts: readonly string[]
}

type ExtractionAnswer = Awaited<
  ReturnType<ReturnType<typeof useExtractRequirements>['mutateAsync']>
>

/** The proposals listed, every statement seen in this dialog, and how many were left out. */
interface Found {
  listed: RequirementProposal[]
  seen: Set<string>
  leftOut: number
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
  })
}

export function RequirementExtraction({ projectId }: { projectId: number }) {
  const t = useT().design
  const [open, setOpen] = React.useState(false)
  if (!useFeature('requirement-extraction')) return null
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setOpen(true)
        }}
      >
        <FileTextIcon /> {t.extractAction}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t.extractTitle}</DialogTitle>
            <DialogDescription>{t.extractDescription}</DialogDescription>
          </DialogHeader>
          {/* Closing unmounts it: the run is aborted and everything it read is forgotten. */}
          {open && <ExtractionPanel projectId={projectId} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * The document of the dialog: the file picked, read and cut into parts, then sent one part at a
 * time, waiting `Retry-After` on a 429; `stop` aborts the request in flight and keeps what came
 * back. The parts live in the stage and in the run only, never in a cache.
 */
function useDocumentRun(projectId: number, onAnswer: (answer: ExtractionAnswer) => void) {
  const extract = useExtractRequirements(projectId)
  const [file, setFile] = React.useState<File | null>(null)
  const [stage, setStage] = React.useState<Stage>({ step: 'pick' })
  const controller = React.useRef<AbortController | null>(null)
  const reading = React.useRef(0)

  React.useEffect(
    () => () => {
      controller.current?.abort()
    },
    [],
  )

  const pick = async (files: File[]) => {
    const picked = files.at(0) ?? null
    const token = ++reading.current
    setFile(picked)
    if (!picked) {
      setStage({ step: 'pick' })
      return
    }
    setStage({ step: 'reading' })
    const read = await readDocumentText(picked, DOCUMENT_MAX_LENGTH)
    // Another file was picked meanwhile.
    if (token !== reading.current) return
    if ('problem' in read) {
      setStage({ step: 'problem', problem: read.problem })
      return
    }
    const parts = documentParts(read.text)
    setStage(
      parts
        ? { step: 'ready', name: documentName(picked.name), parts, length: read.text.length }
        : { step: 'problem', problem: 'tooLong' },
    )
  }

  /** Sends one part, waiting after a 429; answers why the run stops, or null once it was read. */
  const sendPart = async (
    provider: StoredProvider,
    document: DocumentToSend,
    part: number,
    signal: AbortSignal,
  ): Promise<Outcome | null> => {
    const count = document.parts.length
    for (let waits = 0; ; waits++) {
      try {
        const answer = await extract.mutateAsync({
          provider,
          signal,
          text: document.parts[part],
          part,
          parts: count,
          documentName: document.name,
        })
        onAnswer(answer)
        return null
      } catch (error) {
        if (signal.aborted) return { kind: 'stopped' }
        const limited = error instanceof TuyauError && error.status === 429
        if (!limited || waits >= RATE_LIMIT_WAITS)
          return { kind: 'failed', failure: providerCallFailure(error) }
        // The browser reads `Retry-After` only when the API exposes it; a minute otherwise.
        const ms = retryAfterMs(error.rawResponse?.headers.get('Retry-After') ?? null)
        setStage({ step: 'running', part, count, waitSeconds: Math.ceil(ms / 1000) })
        await wait(ms, signal)
        setStage({ step: 'running', part, count, waitSeconds: null })
      }
    }
  }

  const run = async (provider: StoredProvider, document: DocumentToSend) => {
    const abort = new AbortController()
    controller.current = abort
    const count = document.parts.length
    let outcome: Outcome = { kind: 'done' }
    let part = 0
    for (; part < count; part++) {
      setStage({ step: 'running', part, count, waitSeconds: null })
      const stopped = await sendPart(provider, document, part, abort.signal)
      if (stopped) {
        outcome = stopped
        break
      }
    }
    controller.current = null
    setStage({ step: 'ended', read: part, count, outcome })
  }

  const stop = () => {
    controller.current?.abort()
  }

  return { file, stage, pick, run, stop }
}

/**
 * The proposals of the dialog, each listed once across the parts, and the room left in the
 * project: the latest `remaining` the API answered (less what was accepted since), or what the
 * stored list leaves when that is lower.
 */
function useProposals(projectId: number) {
  const t = useT().design
  const save = useSaveRequirement(projectId)
  const stored = useRequirements(projectId).data?.length ?? 0
  const [found, setFound] = React.useState<Found>(() => ({
    listed: [],
    seen: new Set(),
    leftOut: 0,
  }))
  const [answered, setAnswered] = React.useState<number | null>(null)
  const [accepting, setAccepting] = React.useState<ReadonlySet<string>>(() => new Set())
  const live = Math.max(0, DESIGN_LIMITS.requirementsPerProject - stored)

  const add = (answer: ExtractionAnswer) => {
    setFound((before) => {
      const merged = mergeProposals(before.listed, before.seen, answer.proposals)
      return {
        listed: merged.listed,
        seen: merged.seen,
        leftOut: before.leftOut + answer.dropped + merged.repeated,
      }
    })
    setAnswered(answer.remaining)
  }

  const remove = (keys: ReadonlySet<string>) => {
    setFound((before) => ({
      ...before,
      listed: before.listed.filter((proposal) => !keys.has(statementKey(proposal.statement))),
    }))
  }

  const markAccepting = (key: string, pending: boolean) => {
    setAccepting((before) => {
      const next = new Set(before)
      if (pending) next.add(key)
      else next.delete(key)
      return next
    })
  }

  /** Creates the requirement; answers whether it was, for the caller to take it off the list. */
  const accept = async (proposal: RequirementProposal) => {
    const key = statementKey(proposal.statement)
    markAccepting(key, true)
    try {
      await save.mutateAsync({
        body: {
          category: proposal.category,
          priority: proposal.priority,
          statement: proposal.statement,
          measure: proposal.measure,
        },
      })
      setAnswered((before) => (before === null ? null : Math.max(0, before - 1)))
      toast.success(t.proposalAccepted)
      return true
    } catch (error) {
      if (error instanceof TuyauError && error.status === 409) {
        setAnswered(0)
        toast.error(t.proposalFull)
      } else toast.error(getErrorMessage(error, t.proposalAcceptFailed))
      return false
    } finally {
      markAccepting(key, false)
    }
  }

  return { found, remaining: Math.min(live, answered ?? live), accepting, add, remove, accept }
}

function ExtractionPanel({ projectId }: { projectId: number }) {
  const t = useT().design
  const provider = useStoredProvider()
  const proposals = useProposals(projectId)
  const { file, stage, pick, run, stop } = useDocumentRun(projectId, proposals.add)
  const fieldId = React.useId()

  if (!provider)
    return (
      <div className="flex flex-col gap-3">
        <p className="m-0 text-sm text-muted-foreground">{t.extractNoProvider}</p>
        <Button variant="outline" size="sm" className="w-fit" asChild>
          <Link to="/settings">{t.modelReviewOpenSettings}</Link>
        </Button>
      </div>
    )

  const running = stage.step === 'running'
  const started = running || stage.step === 'ended' || proposals.found.seen.size > 0

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <DocumentField
        id={fieldId}
        file={file}
        stage={stage}
        onPick={(files) => {
          void pick(files)
        }}
      />
      <RunStatus
        stage={stage}
        onStart={(document) => {
          void run(provider, document)
        }}
        onStop={stop}
      />
      {started && (
        <ProposalList id={`${fieldId}-proposals`} running={running} proposals={proposals} />
      )}
    </div>
  )
}

function DocumentField({
  id,
  file,
  stage,
  onPick,
}: {
  id: string
  file: File | null
  stage: Stage
  onPick: (files: File[]) => void
}) {
  const t = useT().design
  const { locale } = useLocale()
  const max = new Intl.NumberFormat(locale).format(DOCUMENT_MAX_LENGTH)
  return (
    <>
      <Field>
        <FieldLabel htmlFor={id}>{t.extractFile}</FieldLabel>
        <FileUpload
          id={id}
          accept={DOCUMENT_ACCEPT}
          multiple={false}
          value={file ? [file] : []}
          disabled={stage.step === 'running' || stage.step === 'reading'}
          aria-describedby={`${id}-hint`}
          onValueChange={onPick}
        />
        <FieldDescription id={`${id}-hint`}>{t.extractFileHint(max)}</FieldDescription>
      </Field>
      {stage.step === 'problem' && (
        <p role="alert" className="m-0 text-sm text-destructive">
          {stage.problem === 'tooLong'
            ? t.extractProblems.tooLong(max, REQUIREMENT_EXTRACTION_LIMITS.parts)
            : t.extractProblems[stage.problem]}
        </p>
      )}
    </>
  )
}

/** What the run is doing, in one sentence. */
function useStatusText(stage: Stage): string | null {
  const t = useT().design
  const { locale } = useLocale()
  switch (stage.step) {
    case 'reading':
      return t.extractReading
    case 'ready':
      return t.extractReady(new Intl.NumberFormat(locale).format(stage.length), stage.parts.length)
    case 'running':
      return stage.waitSeconds === null
        ? t.extractPart(stage.part + 1, stage.count)
        : t.extractWaiting(stage.part + 1, stage.waitSeconds)
    case 'ended':
      return t.extractFinished(stage.read, stage.count)
    default:
      return null
  }
}

/** What the run is doing, said in a live region, with the button that starts or stops it. */
function RunStatus({
  stage,
  onStart,
  onStop,
}: {
  stage: Stage
  onStart: (document: DocumentToSend) => void
  onStop: () => void
}) {
  const t = useT().design
  const failureText = useProviderFailureText()
  const status = useStatusText(stage)
  const outcome = stage.step === 'ended' ? stage.outcome : null

  return (
    <div className="flex flex-col gap-2">
      <p role="status" className="m-0 text-[13px] text-muted-foreground">
        {status}
      </p>
      {stage.step === 'running' && (
        <Progress value={(stage.part / stage.count) * 100} aria-label={t.extractProgress} />
      )}
      {stage.step === 'ready' && (
        <Button
          size="sm"
          className="w-fit"
          onClick={() => {
            onStart(stage)
          }}
        >
          {t.extractStart}
        </Button>
      )}
      {stage.step === 'running' && (
        <Button variant="outline" size="sm" className="w-fit" onClick={onStop}>
          <Spinner /> {t.extractStop}
        </Button>
      )}
      {outcome?.kind === 'stopped' && (
        <p className="m-0 text-[13px] text-muted-foreground">{t.extractStopped}</p>
      )}
      {outcome?.kind === 'failed' && (
        <Alert variant="destructive">
          <AlertTitle>{t.extractFailed}</AlertTitle>
          <AlertDescription>{failureText(outcome.failure)}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}

/**
 * The proposals as they arrive. When one leaves the list, focus goes to the first button of the
 * one now in its place, or to the heading once the list is empty.
 */
function ProposalList({
  id,
  running,
  proposals,
}: {
  id: string
  running: boolean
  proposals: ReturnType<typeof useProposals>
}) {
  const t = useT().design
  const { locale } = useLocale()
  const { found, remaining, accepting } = proposals
  const listRef = React.useRef<HTMLDivElement>(null)
  const headingRef = React.useRef<HTMLHeadingElement>(null)
  const focusAt = React.useRef<number | null>(null)
  const roomId = `${id}-room`

  React.useLayoutEffect(() => {
    const index = focusAt.current
    if (index === null) return
    focusAt.current = null
    const items = listRef.current?.querySelectorAll<HTMLElement>('[data-slot="item"]') ?? []
    const next = items.length > 0 ? items[Math.min(index, items.length - 1)] : undefined
    const target = next?.querySelector<HTMLButtonElement>('button:not(:disabled)')
    ;(target ?? headingRef.current)?.focus()
  }, [found.listed])

  const remove = (keys: ReadonlySet<string>) => {
    focusAt.current = Math.max(
      0,
      found.listed.findIndex((proposal) => keys.has(statementKey(proposal.statement))),
    )
    proposals.remove(keys)
  }

  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3
          ref={headingRef}
          id={id}
          tabIndex={-1}
          className="m-0 text-sm font-medium text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          {t.extractProposals} ({new Intl.NumberFormat(locale).format(found.listed.length)})
        </h3>
        {found.listed.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              remove(new Set(found.listed.map((proposal) => statementKey(proposal.statement))))
            }}
          >
            {t.dismissAll}
          </Button>
        )}
      </div>
      <p id={roomId} className="m-0 text-[13px] text-muted-foreground">
        {remaining === 0
          ? t.extractFull(DESIGN_LIMITS.requirementsPerProject)
          : t.extractRemaining(remaining)}
        {found.leftOut > 0 && ` ${t.extractLeftOut(found.leftOut)}`}
      </p>
      {found.listed.length === 0 && !running && (
        <p className="m-0 text-[13px] text-muted-foreground">{t.extractNoProposal}</p>
      )}
      {found.listed.length > 0 && (
        <ItemGroup ref={listRef} aria-labelledby={id} className="gap-2">
          {found.listed.map((proposal) => {
            const key = statementKey(proposal.statement)
            return (
              <ProposalItem
                key={key}
                proposal={proposal}
                full={remaining === 0}
                roomId={roomId}
                accepting={accepting.has(key)}
                onAccept={async () => {
                  if (await proposals.accept(proposal)) remove(new Set([key]))
                }}
                onDismiss={() => {
                  remove(new Set([key]))
                }}
              />
            )
          })}
        </ItemGroup>
      )}
    </section>
  )
}

function ProposalItem({
  proposal,
  full,
  roomId,
  accepting,
  onAccept,
  onDismiss,
}: {
  proposal: RequirementProposal
  /** The project holds its limit: accepting is refused, the element `roomId` says why. */
  full: boolean
  roomId: string
  accepting: boolean
  onAccept: () => Promise<void>
  onDismiss: () => void
}) {
  const t = useT().design
  const risks = proposalRisks(proposal)
  const riskId = React.useId()
  const describedBy = [full ? roomId : null, risks.length > 0 ? riskId : null]
    .filter((id) => id !== null)
    .join(' ')
  return (
    <Item variant="outline" size="sm" className="items-start">
      <ItemContent className="min-w-0 gap-1.5">
        <ItemTitle className="flex flex-wrap items-center gap-2 font-normal">
          <Badge variant={proposal.priority === 'must' ? 'default' : 'secondary'}>
            {t.priorities[proposal.priority]}
          </Badge>
          <Badge variant="outline">{t.categories[proposal.category]}</Badge>
        </ItemTitle>
        {/* Statement, measure and passage are plain text: nothing in them is ever made a link. */}
        <p className="m-0 text-sm break-words text-foreground">{proposal.statement}</p>
        {proposal.measure && (
          <ItemDescription className="break-words">
            {t.measure}: {proposal.measure}
          </ItemDescription>
        )}
        {risks.length > 0 && (
          // A note, not an alert: proposals arrive in batches, each would interrupt the reader.
          // The Accept button names it in its description.
          <Alert variant="warning" role="note" id={riskId}>
            <TriangleAlertIcon aria-hidden />
            <AlertTitle className="flex flex-col gap-0.5">
              {risks.map((risk) => (
                <span key={risk}>{t.proposalRisks[risk]}</span>
              ))}
            </AlertTitle>
            <AlertDescription>{t.proposalRiskNote}</AlertDescription>
          </Alert>
        )}
        {/* The document's own words: a stranger's text, shown as plain text only. */}
        <figure className="m-0 flex flex-col gap-0.5">
          <figcaption className="text-[11px] text-muted-foreground">{t.extractPassage}</figcaption>
          <blockquote className="m-0 border-l-2 border-border pl-3 text-[13px] break-words whitespace-pre-wrap text-muted-foreground">
            {proposal.passage}
          </blockquote>
        </figure>
      </ItemContent>
      <ItemActions>
        <Button
          variant="outline"
          size="sm"
          aria-label={t.acceptItem(proposal.statement)}
          aria-describedby={describedBy === '' ? undefined : describedBy}
          disabled={full || accepting}
          onClick={() => {
            void onAccept()
          }}
        >
          {accepting ? <Spinner /> : <CheckIcon />} {t.accept}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t.dismissItem(proposal.statement)}
          disabled={accepting}
          onClick={onDismiss}
        >
          <XIcon /> {t.dismiss}
        </Button>
      </ItemActions>
    </Item>
  )
}
