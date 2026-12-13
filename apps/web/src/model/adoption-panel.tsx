// The "Bring existing views in" panel of the Model tab, shown while the project has architectures
// not linked to its model: the analysis of their views (`GET /projects/:id/model/adoption`), one
// action per item (create an element, link a view to the model's, rename an id in one view), and
// a "Link this architecture" button per architecture, disabled while a collision blocks it. A
// collision is always the owner's to settle: every reading is shown, none is picked for them.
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
  type AdoptionItemBody,
  useAdoption,
  useAdoptionItem,
  useLinkArchitecture,
} from '@/lib/model-adoption'
import {
  adoptionPending,
  itemId,
  itemsLeft,
  type LinkProblem,
  linkProblemText,
} from '@/model/adoption'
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
import { modelErrorMessage } from '@/model/model-errors'
interface LinkResult {
  title: string
  problems: LinkProblem[]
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
  const [linked, setLinked] = React.useState<LinkResult | null>(null)
  const heading = React.useRef<HTMLHeadingElement>(null)

  const run = async (body: AdoptionItemBody, done: string) => {
    try {
      await item.mutateAsync(body)
      toast.success(done)
      // The settled item's buttons are gone: the focus stays in the panel, on its title.
      heading.current?.focus()
      return true
    } catch (error) {
      toast.error(modelErrorMessage(error, t))
      return false
    }
  }
  const actions: AdoptionActions = {
    run,
    rename: setRenaming,
    busy: item.isPending ? itemId(item.variables) : null,
    link: (architecture) => {
      link.mutate(architecture.id, {
        onSuccess: ({ problems }) => {
          setLinked({ title: architecture.title, problems })
        },
        onError: (error) => toast.error(modelErrorMessage(error, t)),
      })
    },
    linking: link.isPending ? link.variables : null,
  }

  return (
    <>
      {linked && <LinkedAlert result={linked} onDismiss={() => setLinked(null)} />}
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
            <ElementsSection adoption={adoption.data} actions={actions} />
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
          )
        }
      />
    </>
  )
}

/** What the link of an architecture answered: linked, and the write back's warnings if any. */
function LinkedAlert({ result, onDismiss }: { result: LinkResult; onDismiss: () => void }) {
  const t = useT().model
  return (
    <Alert variant={result.problems.length > 0 ? 'warning' : 'success'} role="status">
      <AlertTitle>{t.adoption.linkedTitle(result.title)}</AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        {result.problems.length === 0 ? (
          <span>{t.adoption.linkedClean}</span>
        ) : (
          <>
            <span>{t.adoption.linkProblems}</span>
            <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5">
              {result.problems.map((problem, index) => (
                <li key={`${problem.code}-${String(index)}`}>
                  {linkProblemText(problem, {
                    problems: t.problems,
                    unreadableView: t.adoption.unreadableView,
                  })}
                </li>
              ))}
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
