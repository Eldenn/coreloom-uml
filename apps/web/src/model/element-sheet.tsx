// An element's sheet: what it is (its key, kind and status), its attributes to edit, its relations
// in and out, its parent and children, and the views that draw it; with the operations that
// rewrite views (a key change, a deletion), each behind a dialog that says what it rewrites first,
// the proposed changes about it that wait for the owner (behind `architecture-agents`), and the
// code that realizes it (with `architecture-model` and `code-maps` too).
// Shown beside the Model tab's tree, and over the architecture editor.
import { Link } from '@tanstack/react-router'
import { ArrowRightIcon, KeyRoundIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { TuyauError } from '@/lib/client'
import { useT } from '@/lib/locale'
import { type ElementSheet as Sheet, type ModelElement, useElementSheet } from '@/lib/model'
import { useCodeLinksEnabled } from '@/lib/model-code-links'
import { ElementCodeLinks } from '@/model/element-code-links'
import {
  ChangeKeyDialog,
  DeleteElementDialog,
  DeleteRelationDialog,
  NewRelationDialog,
} from '@/model/element-dialogs'
import { ElementForm } from '@/model/element-form'
import { GeneratedViewsSection } from '@/model/generated-view-dialog'
import { relationName } from '@/model/model-form'
import { ElementProposals } from '@/model/proposals-review'

const STATUS_VARIANT = {
  current: 'secondary',
  planned: 'default',
  deprecated: 'warning',
} as const

// As on the Design tab.
const DECISION_STATUS_VARIANT = {
  proposed: 'warning',
  accepted: 'success',
  superseded: 'secondary',
} as const

interface ElementSheetProps {
  projectId: number
  elementId: number
  /** Every element of the model: the parents offered, the other ends of a new relation. */
  elements: readonly ModelElement[]
  /** Another element named on the sheet was opened (a relation's other end, a parent, a child). */
  onSelect: (elementId: number) => void
  /** The element was deleted. */
  onDeleted: () => void
  /** The element's name as the sheet's title: a heading of the page by default. */
  renderTitle?: (label: string) => React.ReactNode
}

export function ElementSheet({ projectId, elementId, ...rest }: ElementSheetProps) {
  const t = useT().model
  const sheet = useElementSheet(projectId, elementId)
  if (sheet.isPending)
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  if (sheet.isError) {
    const gone = sheet.error instanceof TuyauError && sheet.error.status === 404
    return (
      <Alert variant={gone ? 'default' : 'destructive'}>
        <AlertTitle>{gone ? t.sheetGone : t.sheetLoadFailed}</AlertTitle>
        {!gone && (
          <AlertDescription>
            <Button variant="outline" size="sm" onClick={() => void sheet.refetch()}>
              {t.retry}
            </Button>
          </AlertDescription>
        )}
      </Alert>
    )
  }
  return <SheetBody projectId={projectId} sheet={sheet.data} {...rest} />
}

type Dialog = 'relation' | 'key' | 'delete' | null

function SheetBody({
  projectId,
  sheet,
  elements,
  onSelect,
  onDeleted,
  renderTitle = (label) => <h2 className="m-0 text-lg font-semibold text-foreground">{label}</h2>,
}: Omit<ElementSheetProps, 'elementId'> & { sheet: Sheet }) {
  const t = useT().model
  const { element } = sheet
  const [dialog, setDialog] = React.useState<Dialog>(null)
  const closeDialog = (open: boolean) => {
    if (!open) setDialog(null)
  }
  return (
    <article className="flex flex-col gap-6" aria-label={element.label}>
      <header className="flex flex-col gap-2">
        {renderTitle(element.label)}
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-muted-foreground">{t.key}</span>
          <code className="rounded-sm bg-secondary px-1.5 py-0.5 font-mono text-foreground">
            {element.key}
          </code>
          <Badge variant="outline">{t.kinds[element.kind]}</Badge>
          <Badge variant={STATUS_VARIANT[element.status]}>{t.statuses[element.status]}</Badge>
          {element.external && <Badge variant="secondary">{t.external}</Badge>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setDialog('relation')
            }}
          >
            <PlusIcon /> {t.addRelation}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setDialog('key')
            }}
          >
            <KeyRoundIcon /> {t.changeKey}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="text-destructive"
            onClick={() => {
              setDialog('delete')
            }}
          >
            <Trash2Icon /> {t.delete}
          </Button>
        </div>
      </header>

      <SheetProposals projectId={projectId} element={element} />

      <SheetSection title={t.attributes}>
        <ElementForm
          // A new revision (saved here or elsewhere) starts the form again from what is stored.
          key={`${String(element.id)}:${String(element.revision)}`}
          projectId={projectId}
          elements={elements}
          element={element}
          onDone={() => undefined}
        />
      </SheetSection>

      <Relations projectId={projectId} sheet={sheet} onSelect={onSelect} />

      <SheetCode projectId={projectId} element={element} elements={elements} />

      <Hierarchy sheet={sheet} onSelect={onSelect} />

      <SheetSection title={t.appearances} description={t.appearancesHint}>
        {sheet.appearances.length === 0 ? (
          <p className="m-0 text-[14px] text-muted-foreground">{t.noAppearance}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[14px]">
            {sheet.appearances.map((view) => (
              <li key={view.diagramId}>
                <Link
                  to="/architectures/$id"
                  params={{ id: view.architectureId }}
                  search={{ diagram: view.diagramId }}
                  aria-label={t.openView(t.viewRef(view.architectureTitle, view.title))}
                  className="rounded-sm text-primary-text underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring"
                >
                  {t.viewRef(view.architectureTitle, view.title)}
                </Link>
              </li>
            ))}
            {sheet.appearanceCount > sheet.appearances.length && (
              <li className="text-muted-foreground">
                {t.moreAppearances(sheet.appearanceCount - sheet.appearances.length)}
              </li>
            )}
          </ul>
        )}
      </SheetSection>

      {element.kind === 'system' && (
        <GeneratedViewsSection projectId={projectId} system={element} />
      )}

      <SheetDecisions projectId={projectId} decisions={sheet.decisions ?? []} />
      <SheetSignals signals={sheet.signals ?? []} />

      <NewRelationDialog
        projectId={projectId}
        element={element}
        elements={elements}
        open={dialog === 'relation'}
        onOpenChange={closeDialog}
      />
      <ChangeKeyDialog
        projectId={projectId}
        element={element}
        takenKeys={elements.map((e) => e.key)}
        open={dialog === 'key'}
        onOpenChange={closeDialog}
      />
      <DeleteElementDialog
        projectId={projectId}
        element={element}
        open={dialog === 'delete'}
        onOpenChange={closeDialog}
        onDeleted={onDeleted}
      />
    </article>
  )
}

function SheetSection({
  title,
  description,
  headingRef,
  children,
}: {
  title: string
  description?: string
  /** Set when the focus may be moved to the heading (after a row of the section went). */
  headingRef?: React.Ref<HTMLHeadingElement>
  children: React.ReactNode
}) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3
          id={id}
          ref={headingRef}
          tabIndex={headingRef ? -1 : undefined}
          className="m-0 rounded-sm text-[15px] font-semibold text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          {title}
        </h3>
        {description && <p className="m-0 text-[13px] text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  )
}

/** The proposed changes about the element that wait for the owner; nothing when none waits. */
function SheetProposals({
  projectId,
  element,
}: {
  projectId: number
  element: { id: number; key: string }
}) {
  const t = useT().proposals
  return (
    <ElementProposals
      projectId={projectId}
      element={element}
      renderSection={(cards) => (
        <SheetSection title={t.sheet.title} description={t.sheet.hint}>
          {cards}
        </SheetSection>
      )}
    />
  )
}

/** Its parent and its children, each opening its sheet. */
function Hierarchy({ sheet, onSelect }: { sheet: Sheet; onSelect: (elementId: number) => void }) {
  const t = useT().model
  return (
    <SheetSection title={t.hierarchy}>
      <dl className="m-0 grid gap-2 text-[14px] sm:grid-cols-[8rem_1fr]">
        <dt className="text-muted-foreground">{t.parent}</dt>
        <dd className="m-0">
          {sheet.parent ? (
            <ElementButton element={sheet.parent} onSelect={onSelect} />
          ) : (
            <span className="text-muted-foreground">{t.noParent}</span>
          )}
        </dd>
        <dt className="text-muted-foreground">{t.children}</dt>
        <dd className="m-0">
          {sheet.children.length === 0 ? (
            <span className="text-muted-foreground">{t.noChild}</span>
          ) : (
            <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0">
              {sheet.children.map((child) => (
                <li key={child.id}>
                  <ElementButton element={child} onSelect={onSelect} />
                </li>
              ))}
            </ul>
          )}
        </dd>
      </dl>
    </SheetSection>
  )
}

/**
 * The code that realizes the element (behind `architecture-agents`, `architecture-model` and
 * `code-maps`); nothing while one is off.
 */
function SheetCode({
  projectId,
  element,
  elements,
}: {
  projectId: number
  element: ModelElement
  elements: readonly ModelElement[]
}) {
  const t = useT().model.codeLinks
  const enabled = useCodeLinksEnabled()
  const heading = React.useRef<HTMLHeadingElement>(null)
  if (!enabled) return null
  return (
    <SheetSection title={t.title} description={t.hint} headingRef={heading}>
      <ElementCodeLinks
        projectId={projectId}
        element={element}
        elements={elements}
        focusSection={() => heading.current?.focus()}
      />
    </SheetSection>
  )
}

/**
 * The decisions that name the element (sent with `design-records` on only), each with the
 * requirements it serves; a title opens the decision on the project's Design tab. Nothing when there is none.
 */
function SheetDecisions({
  projectId,
  decisions,
}: {
  projectId: number
  decisions: NonNullable<Sheet['decisions']>
}) {
  const t = useT()
  if (decisions.length === 0) return null
  return (
    <SheetSection title={t.model.decisions} description={t.model.decisionsHint}>
      <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[14px]">
        {decisions.map((decision) => (
          <li
            key={decision.id}
            className="flex flex-col gap-1 rounded-md border border-border px-2 py-1.5"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/projects/$projectId"
                params={{ projectId }}
                search={{ tab: 'design', list: 'decisions', item: decision.id }}
                aria-label={t.model.openDecision(decision.title)}
                className="rounded-sm text-primary-text underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring"
              >
                {decision.title}
              </Link>
              <Badge variant={DECISION_STATUS_VARIANT[decision.status]}>
                {t.design.statuses[decision.status]}
              </Badge>
            </div>
            {decision.requirements.length > 0 && (
              <div className="flex flex-col gap-1 text-[13px]">
                <span className="text-muted-foreground">{t.model.serves}</span>
                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                  {decision.requirements.map((requirement) => (
                    <li key={requirement.id} className="flex items-start gap-2">
                      <Badge variant={requirement.priority === 'must' ? 'default' : 'secondary'}>
                        {t.design.priorities[requirement.priority]}
                      </Badge>
                      <span className="min-w-0 text-foreground">{requirement.statement}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </li>
        ))}
      </ul>
    </SheetSection>
  )
}

/** The design review's signals of the model about the element; nothing when there is none. */
function SheetSignals({ signals }: { signals: NonNullable<Sheet['signals']> }) {
  const t = useT()
  if (signals.length === 0) return null
  return (
    <SheetSection title={t.model.signals} description={t.model.signalsHint}>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[14px]">
        {signals.map((signal) => (
          <li
            key={`${signal.kind}-${signal.keys.join(',')}-${signal.subject}`}
            className="flex flex-col rounded-md border border-border px-2 py-1"
          >
            <span className="text-foreground">{signal.subject}</span>
            <span className="text-[13px] text-muted-foreground">
              {t.design.findings[signal.kind]}
            </span>
          </li>
        ))}
      </ul>
    </SheetSection>
  )
}

/** Another element named on the sheet: opens its sheet. */
function ElementButton({
  element,
  onSelect,
}: {
  element: { id: number; key: string; label: string }
  onSelect: (elementId: number) => void
}) {
  const t = useT().model
  return (
    <Button
      variant="link"
      size="sm"
      className="h-auto p-0"
      aria-label={t.openElement(element.label)}
      onClick={() => {
        onSelect(element.id)
      }}
    >
      {element.label}
    </Button>
  )
}

/** Its relations, out then in, each with the element at its other end. */
function Relations({
  projectId,
  sheet,
  onSelect,
}: {
  projectId: number
  sheet: Sheet
  onSelect: (elementId: number) => void
}) {
  const t = useT().model
  const [deleting, setDeleting] = React.useState<Sheet['outgoing'][number] | null>(null)
  const heading = React.useRef<HTMLHeadingElement>(null)
  const list = (title: string, relations: Sheet['outgoing']) => (
    <div className="flex flex-col gap-1">
      <h4 className="m-0 text-[13px] font-medium text-muted-foreground">{title}</h4>
      {relations.length === 0 ? (
        <p className="m-0 text-[14px] text-muted-foreground">{t.noRelation}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {relations.map((relation) => {
            const name = relationName(sheet.element.label, relation, t.noLabel)
            return (
              <li
                key={relation.id}
                className="flex items-center gap-2 rounded-md border border-border px-2 py-1 text-[14px]"
              >
                <ArrowRightIcon
                  aria-hidden
                  className={
                    relation.fromId === sheet.element.id
                      ? 'size-4 shrink-0 text-muted-foreground'
                      : 'size-4 shrink-0 rotate-180 text-muted-foreground'
                  }
                />
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
                  <ElementButton element={relation.other} onSelect={onSelect} />
                  <span className="text-foreground">{relation.label || t.noLabel}</span>
                  {relation.technology && (
                    <span className="text-muted-foreground">{relation.technology}</span>
                  )}
                  {relation.interaction && (
                    <Badge variant="outline">{t.interactions[relation.interaction]}</Badge>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={t.deleteRelation(name)}
                  onClick={() => {
                    setDeleting(relation)
                  }}
                >
                  <Trash2Icon />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
  return (
    <SheetSection title={t.relations} headingRef={heading}>
      {list(t.outgoing, sheet.outgoing)}
      {list(t.incoming, sheet.incoming)}
      <DeleteRelationDialog
        projectId={projectId}
        relationId={deleting?.id ?? null}
        name={deleting ? relationName(sheet.element.label, deleting, t.noLabel) : ''}
        onClose={() => {
          setDeleting(null)
        }}
        // Its row is gone: the focus stays in the section, on its heading.
        onDeleted={() => heading.current?.focus()}
      />
    </SheetSection>
  )
}
