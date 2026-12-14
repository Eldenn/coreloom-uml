// The "Bring existing views in" panel of the Model tab, shown while the project has architectures
// not linked to its model: the analysis of their views (`GET /projects/:id/model/adoption`), one
// action per item (create an element, link a view to the model's, rename an id in one view), and
// a "Link this architecture" button per architecture, disabled while a collision blocks it and
// confirmed in a dialog that shows what the link does to that architecture. A collision is always
// the owner's to settle: every reading is shown, none is picked for them.
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { toast } from '@/components/ui/sonner'
import { useT } from '@/lib/locale'
import {
  type Adoption,
  type AdoptionItemBody,
  useAdoption,
  useAdoptionItem,
  useLinkArchitecture,
} from '@/lib/model-adoption'
import {
  adoptionPending,
  type AdoptionView,
  itemId,
  itemsLeft,
  type LinkProblem,
  linkProblemText,
  viewsById,
} from '@/model/adoption'
import { AdoptionLinkDialog } from '@/model/adoption-link-dialog'
import { AdoptionRenameDialog, type RenameTarget } from '@/model/adoption-rename-dialog'
import {
  type AdoptionActions,
  ArchitecturesSection,
  CollisionsSection,
  DifferencesSection,
  ElementsSection,
  InvalidIdsSection,
  ParticipantsSection,
  UnreadableSection,
} from '@/model/adoption-sections'
import { ViewLink } from '@/model/element-dialogs'
import { adoptionErrorMessage } from '@/model/model-errors'

type Architecture = Adoption['architectures'][number]

interface LinkResult {
  title: string
  problems: LinkProblem[]
  /** The views the analysis named before the link: its warnings name a view by its id only. */
  views: ReadonlyMap<number, AdoptionView>
}

export function AdoptionPanel({
  projectId,
  modelKeys,
}: {
  projectId: number
  modelKeys: readonly string[]
}) {
  const t = useT().model
  const adoption = useAdoption(projectId)
  const item = useAdoptionItem(projectId)
  const link = useLinkArchitecture(projectId)
  const [renaming, setRenaming] = React.useState<RenameTarget | null>(null)
  const [confirming, setConfirming] = React.useState<Architecture | null>(null)
  const [linkError, setLinkError] = React.useState<string | null>(null)
  const [linked, setLinked] = React.useState<LinkResult | null>(null)
  const heading = React.useRef<HTMLHeadingElement>(null)
  const linkedAlert = React.useRef<HTMLDivElement>(null)
  const justLinked = React.useRef(false)

  const run = async (body: AdoptionItemBody, done: string, focusHeading = true) => {
    try {
      await item.mutateAsync(body)
      toast.success(done)
      // The settled item's buttons are gone: the focus stays in the panel, on its title.
      if (focusHeading) heading.current?.focus()
      return true
    } catch (error) {
      toast.error(adoptionErrorMessage(error, t))
      return false
    }
  }
  const confirmLink = (architecture: Architecture) => {
    // Read before the link: the analysis after it no longer names this architecture's views.
    const views = adoption.data ? viewsById(adoption.data) : new Map<number, AdoptionView>()
    setLinkError(null)
    link.mutate(architecture.id, {
      onSuccess: ({ problems }) => {
        setLinked({ title: architecture.title, problems, views })
        justLinked.current = true
        setConfirming(null)
      },
      onError: (error) => {
        setLinkError(adoptionErrorMessage(error, t))
      },
    })
  }
  const actions: AdoptionActions = {
    run,
    rename: setRenaming,
    busy: item.isPending ? itemId(item.variables) : null,
    pending: item.isPending,
    link: (architecture) => {
      setLinkError(null)
      setConfirming(architecture)
    },
    linking: link.isPending ? link.variables : null,
  }

  return (
    <>
      {linked && (
        <LinkedAlert ref={linkedAlert} result={linked} onDismiss={() => setLinked(null)} />
      )}
      {adoption.isError && (
        <Alert variant="destructive">
          <AlertTitle>{t.adoption.loadFailed}</AlertTitle>
          <AlertDescription>
            <Button variant="outline" size="sm" onClick={() => void adoption.refetch()}>
              {t.retry}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {adoption.data && adoptionPending(adoption.data) && (
        <Card>
          <CardHeader>
            <CardTitle asChild>
              <h2
                ref={heading}
                tabIndex={-1}
                className="m-0 rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
              >
                {t.adoption.title}
              </h2>
            </CardTitle>
            <CardDescription>{t.adoption.description}</CardDescription>
            {itemsLeft(adoption.data) > 0 && (
              <CardAction>
                <Badge variant="warning">{t.adoption.left(itemsLeft(adoption.data))}</Badge>
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <ElementsSection adoption={adoption.data} actions={actions} modelKeys={modelKeys} />
            <CollisionsSection adoption={adoption.data} actions={actions} modelKeys={modelKeys} />
            <InvalidIdsSection adoption={adoption.data} actions={actions} modelKeys={modelKeys} />
            <DifferencesSection adoption={adoption.data} />
            <ParticipantsSection adoption={adoption.data} />
            <UnreadableSection adoption={adoption.data} />
            <ArchitecturesSection adoption={adoption.data} actions={actions} />
          </CardContent>
        </Card>
      )}
      <AdoptionRenameDialog
        target={renaming}
        onClose={() => setRenaming(null)}
        onRename={(target, to) =>
          run(
            { action: 'rename', key: target.id, diagramId: target.view.diagramId, to },
            t.adoption.renamed(target.id, to),
            false,
          )
        }
        onRenamed={() => heading.current?.focus()}
      />
      <AdoptionLinkDialog
        architecture={confirming}
        adoption={adoption.data}
        pending={link.isPending}
        error={linkError}
        onConfirm={confirmLink}
        onClose={() => setConfirming(null)}
        onLinkedClose={() => {
          if (!justLinked.current) return false
          justLinked.current = false
          // The architecture's row went with the link (the whole card after the last one): the
          // focus goes to what the link answered, which stays.
          linkedAlert.current?.focus()
          return true
        }}
      />
    </>
  )
}

/** What the link of an architecture answered: linked, and the write back's warnings if any. */
function LinkedAlert({
  ref,
  result,
  onDismiss,
}: {
  ref: React.Ref<HTMLDivElement>
  result: LinkResult
  onDismiss: () => void
}) {
  const t = useT().model
  return (
    <Alert
      ref={ref}
      tabIndex={-1}
      variant={result.problems.length > 0 ? 'warning' : 'success'}
      role="status"
      className="outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
    >
      <AlertTitle>{t.adoption.linkedTitle(result.title)}</AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        {result.problems.length === 0 ? (
          <span>{t.adoption.linkedClean}</span>
        ) : (
          <>
            <span>{t.adoption.linkProblems}</span>
            <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5">
              {result.problems.map((problem, index) => {
                const { text, subject, view } = linkProblemText(problem, result.views, {
                  problems: t.problems,
                  unreadableView: t.adoption.unreadableView,
                })
                return (
                  <li key={`${problem.code}-${String(index)}`}>
                    {subject !== null && (
                      <>
                        <code className="text-[13px]">{subject}</code>{' '}
                      </>
                    )}
                    {text}
                    {view && (
                      <>
                        {' '}
                        <ViewLink view={view} />
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
          </>
        )}
        <Button variant="outline" size="sm" className="self-start" onClick={onDismiss}>
          {t.adoption.dismiss}
        </Button>
      </AlertDescription>
    </Alert>
  )
}
