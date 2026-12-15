// The confirmation of an architecture's link to the project's model, from the "Bring existing
// views in" panel. The link cannot be undone, so it only goes once the dialog has shown what it
// does to THIS architecture, read from the analysis: the elements it creates, the attributes drawn
// more than one way (the model's value wins: shown, never changed here), and the views that do
// not read.
import * as React from 'react'

import { Alert, AlertDescription } from '@/components/ui/alert'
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
import { Spinner } from '@/components/ui/spinner'
import { useT } from '@/lib/locale'
import type { Adoption } from '@/lib/model-adoption'
import { useListFormat } from '@/lib/use-list-format'
import { differenceValueText, linkBlockers, linkPreview } from '@/model/adoption'

type Architecture = Adoption['architectures'][number]

function PreviewList({
  title,
  hint,
  empty,
  children,
}: {
  title: string
  hint?: string
  empty?: string
  children: React.ReactNode[]
}) {
  const id = React.useId()
  if (children.length === 0 && empty === undefined) return null
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h3 id={id} className="m-0 text-[13px] font-medium text-foreground">
        {title}
      </h3>
      {hint && <p className="m-0 text-[13px] text-muted-foreground">{hint}</p>}
      {children.length === 0 ? (
        <p className="m-0 text-[13px] text-muted-foreground">{empty}</p>
      ) : (
        <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px]">{children}</ul>
      )}
    </section>
  )
}

/**
 * The architecture the dialog is about, as the analysis reads now (it may be read again while the
 * dialog is open), kept while the dialog closes so its words don't empty during the animation.
 */
function useShownArchitecture(
  architecture: Architecture | null,
  adoption: Adoption | undefined,
): Architecture | null {
  const [last, setLast] = React.useState(architecture)
  if (architecture && architecture !== last) setLast(architecture)
  const shown = architecture ?? last
  if (!shown) return null
  return adoption?.architectures.find((candidate) => candidate.id === shown.id) ?? shown
}

export function AdoptionLinkDialog({
  architecture,
  adoption,
  pending,
  error,
  onConfirm,
  onClose,
  onLinkedClose,
}: {
  /** null while closed. */
  architecture: Architecture | null
  adoption: Adoption | undefined
  pending: boolean
  /** Why the last try was refused, in the owner's words. */
  error: string | null
  onConfirm: (architecture: Architecture) => void
  onClose: () => void
  /**
   * When the dialog closes on a link: true moves the focus elsewhere (the button that opened it
   * went with the architecture's row).
   */
  onLinkedClose: () => boolean
}) {
  const t = useT().model
  const list = useListFormat()
  const current = useShownArchitecture(architecture, adoption)
  const blockers = current ? linkBlockers(current) : []
  const refusal = error ?? (blockers.length > 0 ? t.adoption.blockedBy(list(blockers)) : null)

  return (
    <AlertDialog
      open={architecture !== null}
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <AlertDialogContent
        className="max-h-[90vh] overflow-y-auto"
        onCloseAutoFocus={(e) => {
          if (onLinkedClose()) e.preventDefault()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t.adoption.linkTitle(current?.title ?? '')}</AlertDialogTitle>
          <AlertDialogDescription>{t.adoption.linkIntro}</AlertDialogDescription>
        </AlertDialogHeader>
        {refusal && (
          <Alert variant="destructive">
            <AlertDescription>{refusal}</AlertDescription>
          </Alert>
        )}
        {adoption && current && <LinkPreview adoption={adoption} architectureId={current.id} />}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t.cancel}</AlertDialogCancel>
          <AlertDialogAction
            disabled={!current || blockers.length > 0 || pending}
            onClick={(e) => {
              e.preventDefault()
              if (current) onConfirm(current)
            }}
          >
            {pending && <Spinner />}
            {t.adoption.linkConfirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** What the link does to one architecture: what it creates, where the model wins, what won't read. */
function LinkPreview({ adoption, architectureId }: { adoption: Adoption; architectureId: number }) {
  const t = useT().model
  const list = useListFormat()
  const preview = linkPreview(adoption, architectureId)
  const here = (view: { architectureId: number }) => view.architectureId === architectureId
  return (
    <div className="flex flex-col gap-3">
      <PreviewList title={t.adoption.linkCreates} empty={t.adoption.linkCreatesNone}>
        {preview.toCreate.map((element) => (
          <li key={element.key}>
            {element.label} <code>{element.key}</code>{' '}
            <Badge variant="outline">{t.kinds[element.kind]}</Badge>
            {element.parentKey && (
              <span className="text-muted-foreground">
                {' '}
                {t.adoption.inParent(element.parentKey)}
              </span>
            )}
          </li>
        ))}
      </PreviewList>
      <PreviewList title={t.adoption.linkDifferences} hint={t.adoption.linkDifferencesHint}>
        {preview.differences.map((difference) => (
          <li key={`${difference.key}:${difference.field}`}>
            <code>{difference.key}</code> {t.adoption.differenceFields[difference.field]}
            <ul className="m-0 flex list-[circle] flex-col gap-0.5 pl-5">
              {difference.values
                .filter((value) => value.inModel || value.views.some(here))
                .map((value) => (
                  <li key={`${String(value.value)}:${String(value.inModel)}`}>
                    <span className="text-foreground">
                      {differenceValueText(value.value, difference.field, t.adoption)}
                    </span>{' '}
                    {value.inModel ? (
                      <Badge variant="secondary">{t.adoption.modelVariant}</Badge>
                    ) : (
                      <span className="text-muted-foreground">
                        {list(value.views.filter(here).map((view) => view.title))}
                      </span>
                    )}
                  </li>
                ))}
            </ul>
          </li>
        ))}
      </PreviewList>
      <PreviewList title={t.adoption.linkUnreadable} hint={t.adoption.linkUnreadableHint}>
        {preview.unreadable.map((view) => (
          <li key={view.diagramId}>{view.title}</li>
        ))}
      </PreviewList>
    </div>
  )
}
