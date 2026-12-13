// The sections of the "Bring existing views in" panel, one per part of the analysis. Each item
// names the views it comes from (links that open the architecture on that view); those the owner
// settles carry their actions (create, link, rename in one view), the others are read only.
import * as React from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useT } from '@/lib/locale'
import type { Adoption, AdoptionItemBody } from '@/lib/model-adoption'
import {
  type AdoptionView,
  type CollisionChoice,
  collisionChoices,
  itemId,
  linkBlockers,
  renameSuggestion,
} from '@/model/adoption'
import type { RenameTarget } from '@/model/adoption-rename-dialog'
import { ViewLink } from '@/model/element-dialogs'

type ModelText = ReturnType<typeof useT>['model']

/** What the sections need to act on an item; `busy` names the item on its way (`itemId`). */
export interface AdoptionActions {
  run: (body: AdoptionItemBody, done: string) => Promise<boolean>
  rename: (target: RenameTarget) => void
  busy: string | null
  link: (architecture: Adoption['architectures'][number]) => void
  linking: number | null
}

function Section({
  title,
  hint,
  children,
}: {
  title: string
  hint?: string
  children: React.ReactNode
}) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h3 id={id} className="m-0 text-[15px] font-semibold text-foreground">
          {title}
        </h3>
        {hint && <p className="m-0 text-[13px] text-muted-foreground">{hint}</p>}
      </div>
      <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">{children}</ul>
    </section>
  )
}

/** The views an item is drawn in, each a link to it. */
function Views({ views }: { views: readonly AdoptionView[] }) {
  const t = useT().model.adoption
  return (
    <p className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
      <span>{t.from}</span>
      {views.map((view) => (
        <ViewLink key={view.diagramId} view={view} />
      ))}
    </p>
  )
}

function Row({ children }: { children: React.ReactNode }) {
  return <li className="flex flex-wrap items-start justify-between gap-2 py-2.5">{children}</li>
}

/** An action button of one item: shows a spinner while that very item is on its way. */
function ItemButton({
  busy,
  label,
  children,
  onClick,
}: {
  busy: boolean
  label: string
  children: React.ReactNode
  onClick: () => void
}) {
  return (
    <Button variant="outline" size="sm" aria-label={label} disabled={busy} onClick={onClick}>
      {busy && <Spinner />}
      {children}
    </Button>
  )
}

interface SectionProps {
  adoption: Adoption
}

interface ActingProps extends SectionProps {
  actions: AdoptionActions
}

export function ElementsSection({ adoption, actions }: ActingProps) {
  const t = useT().model
  const toCreate = adoption.elements.filter((element) => !element.inModel)
  const inModel = adoption.elements.length - toCreate.length
  if (adoption.elements.length === 0) return null
  return (
    <Section title={t.adoption.elements} hint={t.adoption.elementsHint}>
      {toCreate.map((element) => {
        const body = { action: 'create', key: element.key } as const
        return (
          <Row key={element.key}>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-sm text-foreground">
                {element.label} <code className="text-[13px]">{element.key}</code>{' '}
                <Badge variant="outline">{t.kinds[element.kind]}</Badge>
              </span>
              <Views views={element.views} />
            </div>
            <ItemButton
              busy={actions.busy === itemId(body)}
              label={t.adoption.createOf(element.key)}
              onClick={() => void actions.run(body, t.adoption.created(element.key))}
            >
              {t.adoption.create}
            </ItemButton>
          </Row>
        )
      })}
      {inModel > 0 && (
        <li className="py-2.5 text-[13px] text-muted-foreground">{t.adoption.inModel(inModel)}</li>
      )}
    </Section>
  )
}

/** One view's reading of a colliding id, and its actions there. */
function ChoiceActions({
  choice,
  actions,
  taken,
}: {
  choice: CollisionChoice
  actions: AdoptionActions
  taken: readonly string[]
}) {
  const t = useT().model
  const { key, view } = choice
  const name = t.viewRef(view.architectureTitle, view.title)
  const create = { action: 'create', key, diagramId: view.diagramId } as const
  const link = { action: 'link', key, diagramId: view.diagramId } as const
  return (
    <div className="flex flex-wrap gap-2">
      {choice.actions.includes('create') && (
        <ItemButton
          busy={actions.busy === itemId(create)}
          label={t.adoption.createFrom(key, name)}
          onClick={() => void actions.run(create, t.adoption.created(key))}
        >
          {t.adoption.createHere}
        </ItemButton>
      )}
      {choice.actions.includes('link') && (
        <ItemButton
          busy={actions.busy === itemId(link)}
          label={t.adoption.linkOf(key, name)}
          onClick={() => void actions.run(link, t.adoption.linked(key))}
        >
          {t.adoption.linkHere}
        </ItemButton>
      )}
      <ItemButton
        busy={false}
        label={t.adoption.renameOf(key, name)}
        onClick={() => {
          actions.rename({
            id: key,
            view,
            suggestion: renameSuggestion(key, choice.variant.label, taken),
          })
        }}
      >
        {t.adoption.renameHere}
      </ItemButton>
    </div>
  )
}

/** Every key the plan or the model uses: a rename never suggests one of them. */
function takenKeys(adoption: Adoption, modelKeys: readonly string[]) {
  return [
    ...modelKeys,
    ...adoption.elements.map((element) => element.key),
    ...adoption.collisions.map((collision) => collision.key),
  ]
}

export function CollisionsSection({
  adoption,
  actions,
  modelKeys,
}: ActingProps & { modelKeys: readonly string[] }) {
  const t = useT().model
  if (adoption.collisions.length === 0) return null
  const taken = takenKeys(adoption, modelKeys)
  return (
    <Section title={t.adoption.collisions} hint={t.adoption.collisionsHint}>
      {adoption.collisions.map((collision) => {
        const choices = collisionChoices(collision)
        const fields = collision.fields.map((field) => t.adoption.collisionFields[field]).join(', ')
        return (
          <li key={collision.key} className="flex flex-col gap-2 py-2.5">
            <span className="text-sm text-foreground">
              <code className="text-[13px]">{collision.key}</code> — {t.adoption.differ(fields)}
            </span>
            <ul className="m-0 flex list-none flex-col gap-2 border-l-2 border-warning/40 pl-3">
              {collision.variants.map((variant) => (
                <li key={`${variant.kind}:${variant.label}`} className="flex flex-col gap-1.5">
                  <span className="text-sm text-foreground">
                    {t.adoption.variant(variant.label, t.kinds[variant.kind])}{' '}
                    {variant.inModel && (
                      <Badge variant="secondary">{t.adoption.modelVariant}</Badge>
                    )}
                  </span>
                  {variant.inModel ? (
                    <Views views={variant.views} />
                  ) : (
                    choices
                      .filter((choice) => choice.variant === variant)
                      .map((choice) => (
                        <div
                          key={choice.view.diagramId}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <ViewLink view={choice.view} />
                          <ChoiceActions choice={choice} actions={actions} taken={taken} />
                        </div>
                      ))
                  )}
                </li>
              ))}
            </ul>
          </li>
        )
      })}
    </Section>
  )
}

export function InvalidIdsSection({
  adoption,
  actions,
  modelKeys,
}: ActingProps & { modelKeys: readonly string[] }) {
  const t = useT().model
  if (adoption.invalidIds.length === 0) return null
  const taken = takenKeys(adoption, modelKeys)
  return (
    <Section title={t.adoption.invalidIds} hint={t.adoption.invalidIdsHint}>
      {adoption.invalidIds.flatMap((invalid) =>
        invalid.views.map((view) => (
          <Row key={`${invalid.id}:${String(view.diagramId)}`}>
            <span className="flex flex-wrap items-center gap-2 text-sm">
              <code className="text-[13px]">{invalid.id}</code>
              <ViewLink view={view} />
            </span>
            <ItemButton
              busy={false}
              label={t.adoption.renameOf(invalid.id, t.viewRef(view.architectureTitle, view.title))}
              onClick={() => {
                actions.rename({
                  id: invalid.id,
                  view,
                  suggestion: renameSuggestion(invalid.id, '', taken),
                })
              }}
            >
              {t.adoption.renameHere}
            </ItemButton>
          </Row>
        )),
      )}
    </Section>
  )
}

function valueText(value: string | boolean | null, t: ModelText['adoption']) {
  if (value === null) return t.noValue
  if (typeof value === 'boolean') return value ? t.yes : t.no
  return value
}

export function DifferencesSection({ adoption }: SectionProps) {
  const t = useT().model
  if (adoption.differences.length === 0) return null
  return (
    <Section title={t.adoption.differences} hint={t.adoption.differencesHint}>
      {adoption.differences.map((difference) => (
        <li key={`${difference.key}:${difference.field}`} className="flex flex-col gap-1 py-2.5">
          <span className="text-sm text-foreground">
            {t.adoption.difference(difference.key, t.adoption.differenceFields[difference.field])}
          </span>
          <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px]">
            {difference.values.map((value) => (
              <li key={`${String(value.value)}:${String(value.inModel)}`}>
                <span className="text-foreground">{valueText(value.value, t.adoption)}</span>{' '}
                {value.inModel && <Badge variant="secondary">{t.adoption.modelVariant}</Badge>}
                {value.views.length > 0 && <Views views={value.views} />}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </Section>
  )
}

export function ParticipantsSection({ adoption }: SectionProps) {
  const t = useT().model
  if (adoption.participants.length === 0) return null
  return (
    <Section title={t.adoption.participants}>
      {adoption.participants.map((participant) => (
        <li key={participant.key} className="flex flex-col gap-1 py-2.5">
          <span className="text-sm text-foreground">
            {t.adoption.participant(
              participant.key,
              t.adoption.participantTargets[participant.target],
            )}
          </span>
          <Views views={participant.views} />
        </li>
      ))}
    </Section>
  )
}

export function UnreadableSection({ adoption }: SectionProps) {
  const t = useT().model
  if (adoption.unreadableViews.length === 0) return null
  return (
    <Section title={t.adoption.unreadable} hint={t.adoption.unreadableHint}>
      {adoption.unreadableViews.map((view) => (
        <li key={view.diagramId} className="py-2.5 text-sm">
          <ViewLink view={view} />
        </li>
      ))}
    </Section>
  )
}

export function ArchitecturesSection({ adoption, actions }: ActingProps) {
  const t = useT().model
  return (
    <Section title={t.adoption.architectures}>
      {adoption.architectures.map((architecture) => {
        const blockers = linkBlockers(architecture)
        const blockedId = `adoption-blocked-${String(architecture.id)}`
        const busy = actions.linking === architecture.id
        return (
          <Row key={architecture.id}>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm text-foreground">{architecture.title}</span>
              <span className="text-[13px] text-muted-foreground">
                {t.adoption.views(architecture.viewCount)}
              </span>
              {blockers.length > 0 && (
                <span id={blockedId} className="text-[13px] text-destructive">
                  {t.adoption.blockedBy(blockers.join(', '))}
                </span>
              )}
            </div>
            <Button
              variant="outline"
              size="sm"
              aria-label={t.adoption.linkArchitecture(architecture.title)}
              aria-describedby={blockers.length > 0 ? blockedId : undefined}
              disabled={blockers.length > 0 || actions.linking !== null}
              onClick={() => {
                actions.link(architecture)
              }}
            >
              {busy && <Spinner />}
              {t.adoption.link}
            </Button>
          </Row>
        )
      })}
    </Section>
  )
}
