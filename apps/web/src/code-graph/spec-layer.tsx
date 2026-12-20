// The specification layer of the Code tab (behind `requirement-verdicts` and `design-records`, on
// top of `code-maps` and `code-graph`, which the tab itself needs): the project's requirements
// beside the graph with their verdicts, the graph coloured by the worst verdict of what touches
// each node (or "not covered"), one requirement shown on the graph, its evidence in the code panel
// when the verdict was read at the shown map's commit, and a node linked by choosing it in the
// graph. What a node takes from the requirements is computed by `src/lib/spec-layer.ts`.
import { ExternalLinkIcon, FileCodeIcon, LinkIcon, XIcon } from 'lucide-react'
import * as React from 'react'

import { CodeSource } from '@/code-graph/code-source'
import type { SpecGraph, SpecRequirement } from '@/code-graph/use-spec-graph'
import { SELECTED_HEADING_ID } from '@/code-graph/use-spec-graph'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import { getErrorMessage } from '@/lib/client'
import type { CodeTarget } from '@/lib/code-graph-view'
import type { Requirement } from '@/lib/design-records'
import { useLocale, useT } from '@/lib/locale'
import { evidencePlace, shortCommit, verdictComment } from '@/lib/requirement-review'
import { useAddLink } from '@/lib/requirement-verdicts'
import {
  type Coverage,
  COVERAGE_TONE,
  evidenceInPanel,
  isLinkableKind,
  type NodeCoverage,
  type SpecLayer,
} from '@/lib/spec-layer'

const BADGE_VARIANT = {
  danger: 'destructive',
  warning: 'warning',
  info: 'default',
  success: 'success',
  neutral: 'secondary',
} as const

/** A state in words, coloured by its tone: the words carry it, never the colour alone. */
export function CoverageBadge({ coverage }: { coverage: Coverage }) {
  const t = useT().specLayer
  return (
    <Badge variant={BADGE_VARIANT[COVERAGE_TONE[coverage]]} title={t.stateHints[coverage]}>
      {t.states[coverage]}
    </Badge>
  )
}

/** What the layer's props pass down from the tab. */
interface AsideProps {
  spec: SpecGraph
  mapCommit: string | null
  pick: boolean
  onSelect: (requirementId: number | null) => void
  onPick: () => void
  onShowEvidence: (target: CodeTarget, statement: string) => void
}

/** The requirements beside the graph, and the one shown on it, with its verdict and evidence. */
export function RequirementsAside({ maxHeight, ...props }: AsideProps & { maxHeight: number }) {
  const t = useT().specLayer
  return (
    <aside
      aria-labelledby="spec-layer-title"
      // Beside the graph (wide screens), as tall as the graph and scrolled; stacked above it on
      // narrow ones, as tall as it needs.
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-3 lg:max-h-(--aside-max) lg:overflow-y-auto"
      style={{ '--aside-max': `${String(maxHeight)}px` } as React.CSSProperties}
    >
      <div className="flex flex-col gap-1">
        <h2 id="spec-layer-title" className="m-0 text-sm font-semibold text-foreground">
          {t.title}
        </h2>
        <p className="m-0 text-[12.5px] text-muted-foreground">{t.intro}</p>
      </div>
      <AsideBody {...props} />
    </aside>
  )
}

function AsideBody({ spec, mapCommit, pick, onSelect, onPick, onShowEvidence }: AsideProps) {
  const t = useT().specLayer
  if (spec.failed)
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex flex-col items-start gap-2">
          <span>{t.loadFailed}</span>
          <Button variant="outline" size="sm" onClick={spec.retry}>
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  if (!spec.ready) return <Skeleton className="h-40 w-full" />
  if (spec.requirements.length === 0)
    return <p className="m-0 text-[13px] text-muted-foreground">{t.none}</p>
  return (
    <>
      <ul aria-label={t.listLabel} className="m-0 flex list-none flex-col gap-1 p-0">
        {spec.requirements.map((item) => {
          const pressed = spec.selected?.requirement.id === item.requirement.id
          return (
            <li key={item.requirement.id}>
              <Button
                variant={pressed ? 'secondary' : 'ghost'}
                aria-pressed={pressed}
                className="h-auto w-full flex-col items-start gap-1.5 py-2 text-left whitespace-normal"
                onClick={() => {
                  // The requirement already shown is framed again (the X clears it).
                  onSelect(item.requirement.id)
                }}
              >
                <span className="text-[13px] font-medium text-foreground">
                  {item.requirement.statement}
                </span>
                <CoverageBadge coverage={item.coverage} />
              </Button>
            </li>
          )
        })}
      </ul>
      {spec.selected && (
        <SelectedRequirement
          item={spec.selected}
          layer={spec.layer}
          mapCommit={mapCommit}
          pick={pick}
          onClear={() => {
            onSelect(null)
          }}
          onPick={onPick}
          onShowEvidence={onShowEvidence}
        />
      )}
    </>
  )
}

/** The requirement shown on the graph: where it sits, its verdict, comment, missing and evidence. */
function SelectedRequirement({
  item,
  layer,
  mapCommit,
  pick,
  onClear,
  onPick,
  onShowEvidence,
}: {
  item: SpecRequirement
  layer: SpecLayer | null
  mapCommit: string | null
  pick: boolean
  onClear: () => void
  onPick: () => void
  onShowEvidence: (target: CodeTarget, statement: string) => void
}) {
  const t = useT().specLayer
  const id = item.requirement.id
  const placed = layer?.placed.get(id)?.length ?? 0
  const unplaced = layer?.unplaced.get(id) ?? 0
  return (
    <section
      aria-labelledby={SELECTED_HEADING_ID}
      className="flex flex-col gap-3 border-t border-border pt-3"
    >
      <div className="flex items-start gap-2">
        <h3
          id={SELECTED_HEADING_ID}
          // Takes the focus when the graph is framed again and the focus was not in it.
          tabIndex={-1}
          className="m-0 min-w-0 flex-1 text-[13px] font-semibold break-words text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          {t.showing(item.requirement.statement)}
        </h3>
        <Button variant="ghost" size="icon-sm" aria-label={t.clear} onClick={onClear}>
          <XIcon aria-hidden />
        </Button>
      </div>
      <div className="flex flex-col gap-1 text-[12.5px] text-muted-foreground">
        {item.coverage === 'uncovered' ? (
          <p className="m-0">{t.noLink}</p>
        ) : (
          <>
            <p className="m-0">{t.placed(placed)}</p>
            {placed > 2 && <p className="m-0">{t.pathNote}</p>}
          </>
        )}
        {unplaced > 0 && <p className="m-0">{t.notPlaced(unplaced)}</p>}
      </div>
      {!pick && (
        <Button variant="outline" size="sm" className="w-fit" onClick={onPick}>
          <LinkIcon aria-hidden /> {t.linkNode}
        </Button>
      )}
      <VerdictDetail item={item} mapCommit={mapCommit} onShowEvidence={onShowEvidence} />
    </section>
  )
}

function VerdictDetail({
  item,
  mapCommit,
  onShowEvidence,
}: {
  item: SpecRequirement
  mapCommit: string | null
  onShowEvidence: (target: CodeTarget, statement: string) => void
}) {
  const t = useT().specLayer
  const tv = useT().requirementVerdicts
  const { locale } = useLocale()
  const { verdict } = item
  if (!verdict)
    return (
      <div className="flex flex-col gap-1">
        <h4 className="m-0 text-[12.5px] font-semibold text-foreground">{t.verdict}</h4>
        <p className="m-0 text-[12.5px] text-muted-foreground">{t.noVerdict}</p>
      </div>
    )
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
    new Date(verdict.updatedAt),
  )
  const comment = verdictComment(verdict.comment, verdict.missing, tv.missingTitle)
  const where = evidenceInPanel(verdict.commit, mapCommit)
  return (
    <div className="flex flex-col gap-2">
      <h4 className="m-0 text-[12.5px] font-semibold text-foreground">{t.verdict}</h4>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge
          variant={BADGE_VARIANT[COVERAGE_TONE[verdict.verdict]]}
          data-testid="spec-verdict-value"
        >
          {tv.verdictValues[verdict.verdict]}
        </Badge>
        {verdict.stale && <Badge variant="warning">{tv.stale}</Badge>}
      </div>
      {verdict.stale && <p className="m-0 text-[12px] text-muted-foreground">{tv.staleText}</p>}
      <p className="m-0 text-[12px] text-muted-foreground">
        {tv.verdictOf(verdict.provider.model, date, shortCommit(verdict.commit))}
      </p>
      {/* Plain text, never linked: the repository's text may have steered it. */}
      {comment !== '' && (
        <p className="m-0 text-[13px] whitespace-pre-wrap text-foreground">{comment}</p>
      )}
      <p className="m-0 text-[12px] text-muted-foreground">{tv.opinion}</p>
      <h4 className="m-0 text-[12.5px] font-semibold text-foreground">{t.evidence}</h4>
      {verdict.evidence.length === 0 ? (
        <p className="m-0 text-[12.5px] text-muted-foreground">{t.noEvidence}</p>
      ) : (
        <>
          {where !== 'panel' && (
            <p className="m-0 text-[12px] text-muted-foreground">
              {where === 'no_commit'
                ? t.noMapCommit
                : t.otherCommit(shortCommit(verdict.commit), shortCommit(mapCommit ?? ''))}
            </p>
          )}
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {verdict.evidence.map((evidence) => {
              const place = evidencePlace(evidence)
              return (
                <li key={place} className="flex min-w-0 items-center gap-1">
                  {where === 'panel' ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-auto min-w-0 justify-start py-1 font-mono text-[12px] break-all whitespace-normal"
                      aria-label={t.showEvidence(place)}
                      onClick={() => {
                        onShowEvidence(
                          { path: evidence.path, line: evidence.fromLine, toLine: evidence.toLine },
                          item.requirement.statement,
                        )
                      }}
                    >
                      <FileCodeIcon aria-hidden />
                      <span className="min-w-0 text-left">{place}</span>
                    </Button>
                  ) : (
                    <span className="min-w-0 px-2 py-1 font-mono text-[12px] break-all text-foreground">
                      {place}
                    </span>
                  )}
                  {evidence.url && (
                    <Button variant="ghost" size="icon-sm" asChild>
                      <a
                        href={evidence.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={t.evidenceOnGithub(place)}
                      >
                        <ExternalLinkIcon aria-hidden />
                      </a>
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}

/** The code panel for one piece of evidence: the existing route, at the shown map's commit. */
export function EvidenceSheet({
  mapId,
  evidence,
  onClose,
}: {
  mapId: number
  evidence: { target: CodeTarget; statement: string } | null
  onClose: () => void
}) {
  const t = useT().specLayer
  return (
    <Sheet
      open={evidence !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        {evidence && (
          <>
            <SheetHeader className="pr-12">
              <SheetTitle>{t.evidenceTitle}</SheetTitle>
              <SheetDescription className="break-words">
                {t.evidenceDescription(evidence.statement)}
              </SheetDescription>
            </SheetHeader>
            <div className="px-4 pb-6">
              <CodeSource mapId={mapId} target={evidence.target} />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

/** The requirements that touch a node, in its side panel. */
export function NodeRequirements({
  coverage,
  requirements,
  onShow,
}: {
  coverage: NodeCoverage | undefined
  requirements: readonly SpecRequirement[]
  onShow: (requirementId: number) => void
}) {
  const t = useT().specLayer
  const byId = new Map(requirements.map((item) => [item.requirement.id, item]))
  const group = (ids: readonly number[]) =>
    ids.flatMap((id) => {
      const item = byId.get(id)
      return item ? [item] : []
    })
  const here = group(coverage?.direct ?? [])
  const inside = group(coverage?.inside ?? [])
  return (
    <section aria-labelledby="node-requirements-title" className="flex flex-col gap-2">
      <h3 id="node-requirements-title" className="m-0 text-[13px] font-semibold text-foreground">
        {t.nodeTitle}
      </h3>
      {here.length === 0 && inside.length === 0 ? (
        <p className="m-0 text-[13px] text-muted-foreground">{t.nodeNone}</p>
      ) : (
        <>
          <RequirementGroup title={t.linkedHere} items={here} onShow={onShow} />
          <RequirementGroup title={t.linkedInside} items={inside} onShow={onShow} />
        </>
      )}
    </section>
  )
}

function RequirementGroup({
  title,
  items,
  onShow,
}: {
  title: string
  items: readonly SpecRequirement[]
  onShow: (requirementId: number) => void
}) {
  if (items.length === 0) return null
  return (
    <div className="flex flex-col gap-1">
      <h4 className="m-0 text-[12.5px] font-medium text-muted-foreground">{title}</h4>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {items.map((item) => (
          <li key={item.requirement.id}>
            <Button
              variant="ghost"
              size="sm"
              className="h-auto w-full flex-wrap justify-start gap-2 py-1.5 text-left whitespace-normal"
              onClick={() => {
                onShow(item.requirement.id)
              }}
            >
              <span className="min-w-0 flex-1 text-[13px] text-foreground">
                {item.requirement.statement}
              </span>
              <CoverageBadge coverage={item.coverage} />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The "Link a node" mode: what to do, and how to leave it. */
export function PickBanner({ statement, onCancel }: { statement: string; onCancel: () => void }) {
  const t = useT().specLayer
  return (
    <Alert>
      <LinkIcon aria-hidden />
      <AlertTitle>{t.pickTitle}</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1">{t.pickText(statement)}</span>
        <Button variant="outline" size="sm" onClick={onCancel}>
          {t.cancelPick}
        </Button>
      </AlertDescription>
    </Alert>
  )
}

/** The node chosen in "Link a node" mode, confirmed before it is posted. */
export function PickConfirm({
  projectId,
  requirement,
  candidate,
  onCancel,
  onLinked,
}: {
  projectId: number
  requirement: Requirement
  candidate: { key: string; label: string; kind: string } | null
  onCancel: () => void
  onLinked: () => void
}) {
  const t = useT().specLayer
  const add = useAddLink(projectId)
  const [refusal, setRefusal] = React.useState<string | null>(null)
  const linkable = candidate !== null && isLinkableKind(candidate.kind)
  const link = async () => {
    if (!candidate) return
    setRefusal(null)
    try {
      await add.mutateAsync({ requirementId: requirement.id, codeKey: candidate.key })
      toast.success(t.linked)
      onLinked()
    } catch (error) {
      setRefusal(getErrorMessage(error, t.linkFailed))
    }
  }
  return (
    <AlertDialog
      open={candidate !== null}
      onOpenChange={(open) => {
        // The link being posted: Escape or a click outside does not drop it half way.
        if (!open && !add.isPending) {
          setRefusal(null)
          onCancel()
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t.confirmTitle}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">
            {candidate &&
              (linkable
                ? t.confirmText(candidate.label, requirement.statement)
                : t.notLinkable(candidate.label))}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {candidate && (
          <p className="m-0 font-mono text-[12px] break-all text-muted-foreground">
            {candidate.key}
          </p>
        )}
        {refusal && (
          <p role="alert" className="m-0 text-[13px] text-destructive">
            {refusal}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={add.isPending}>{t.cancel}</AlertDialogCancel>
          {linkable && (
            <AlertDialogAction
              disabled={add.isPending}
              onClick={(event) => {
                event.preventDefault()
                void link()
              }}
            >
              {t.confirm}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
