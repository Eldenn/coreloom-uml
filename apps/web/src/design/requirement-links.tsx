// A requirement's links to the code (behind `requirement-verdicts`): the nodes of the newest code
// map where it lives, proposed by the owner's own model from the code graph (never the source) or
// linked by hand by code key, each confirmed, dismissed or removed by the owner. Only confirmed
// links are read when a review judges the requirement.
import { Link } from '@tanstack/react-router'
import {
  CheckIcon,
  ChevronDownIcon,
  EyeOffIcon,
  SparklesIcon,
  WaypointsIcon,
  XIcon,
} from 'lucide-react'
import * as React from 'react'
import { z } from 'zod'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useAppForm } from '@/components/ui/form'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { getErrorMessage } from '@/lib/client'
import type { Requirement } from '@/lib/design-records'
import { useFeature } from '@/lib/feature-flags'
import { providerCallFailure, useStoredProvider } from '@/lib/llm-provider'
import { useT } from '@/lib/locale'
import { linkPlace, sortLinks } from '@/lib/requirement-review'
import {
  CODE_KEY_MAX_LENGTH,
  type RequirementCodeLink,
  useAddLink,
  useDecideLink,
  useProposeLinks,
  useRemoveLink,
  useRequirementLinks,
} from '@/lib/requirement-verdicts'
import { useProviderFailureText } from '@/llm/provider-failure'

const STATE_VARIANT = {
  confirmed: 'success',
  proposed: 'warning',
  dismissed: 'secondary',
} as const

export function RequirementLinks({
  projectId,
  requirement,
}: {
  projectId: number
  requirement: Requirement
}) {
  const t = useT().requirementVerdicts
  const tLayer = useT().specLayer
  // Choosing the node in the graph needs the Code tab's graph.
  const codeGraph = useFeature('code-graph')
  const query = useRequirementLinks(projectId, true)
  const [open, setOpen] = React.useState(false)
  const contentId = React.useId()
  if (!query.data) return null

  const links = sortLinks(query.data.links.filter((link) => link.requirementId === requirement.id))
  const confirmed = links.filter((link) => link.state === 'confirmed').length
  const proposed = links.filter((link) => link.state === 'proposed').length
  const hasMap = query.data.codeMapId !== null

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-2">
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 h-auto w-fit text-left whitespace-normal text-muted-foreground"
          aria-controls={contentId}
          aria-label={`${t.linksSummary(confirmed, proposed)} · ${t.linksOf(requirement.statement)}`}
        >
          <ChevronDownIcon
            aria-hidden
            className={
              open
                ? 'rotate-180 transition-transform duration-fast'
                : 'transition-transform duration-fast'
            }
          />
          {t.linksSummary(confirmed, proposed)}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent
        id={contentId}
        className="flex flex-col gap-3 rounded-md border border-border p-3"
      >
        {!hasMap ? (
          <p className="m-0 text-[13px] text-muted-foreground">{t.noMap}</p>
        ) : (
          <>
            {links.length === 0 ? (
              <p className="m-0 text-[13px] text-muted-foreground">{t.noLink}</p>
            ) : (
              <ul
                aria-label={t.linksOf(requirement.statement)}
                className="m-0 flex list-none flex-col gap-2 p-0"
              >
                {links.map((link) => (
                  <LinkRow key={link.id} projectId={projectId} link={link} />
                ))}
              </ul>
            )}
            <ProposeLinks projectId={projectId} requirementId={requirement.id} />
            <AddLinkForm projectId={projectId} requirementId={requirement.id} />
            {codeGraph && (
              <Button variant="outline" size="sm" className="w-fit" asChild>
                <Link
                  to="/projects/$projectId"
                  params={{ projectId }}
                  search={{ tab: 'code', requirement: requirement.id, pick: true }}
                >
                  <WaypointsIcon aria-hidden /> {tLayer.pickInGraph}
                </Link>
              </Button>
            )}
          </>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

/** One linked node: its kind, name and path, its state in words, and what the owner can do. */
function LinkRow({ projectId, link }: { projectId: number; link: RequirementCodeLink }) {
  const t = useT().requirementVerdicts
  const decide = useDecideLink(projectId)
  const remove = useRemoveLink(projectId)
  const name = link.node?.name ?? link.codeKey
  const busy = decide.isPending || remove.isPending
  const onError = (error: unknown) => {
    toast.error(getErrorMessage(error, t.linkFailed))
  }
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1.5 rounded-md bg-secondary/40 px-2.5 py-2">
      <div className="flex min-w-[min(100%,16rem)] flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {link.node && <Badge variant="outline">{link.node.kind}</Badge>}
          <span className="text-[13px] font-medium break-all text-foreground">{name}</span>
          <Badge variant={STATE_VARIANT[link.state]}>{t.states[link.state]}</Badge>
          {link.orphaned && (
            <Badge variant="destructive" className="h-auto rounded-md text-left whitespace-normal">
              {t.orphaned}
            </Badge>
          )}
        </div>
        <p className="m-0 font-mono text-[12px] break-all text-muted-foreground">
          {linkPlace(link, t.nodeGone)}
        </p>
        <p className="m-0 text-[12px] text-muted-foreground">
          {link.origin === 'owner' ? t.byOwner : t.byModel(link.provider?.model ?? '')}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {link.state !== 'confirmed' && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            aria-label={t.confirmLink(name)}
            onClick={() => {
              decide.mutate({ id: link.id, state: 'confirmed' }, { onError })
            }}
          >
            <CheckIcon aria-hidden /> {t.confirm}
          </Button>
        )}
        {link.state !== 'dismissed' && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            aria-label={t.dismissLink(name)}
            onClick={() => {
              decide.mutate({ id: link.id, state: 'dismissed' }, { onError })
            }}
          >
            <EyeOffIcon aria-hidden /> {t.dismiss}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          disabled={busy}
          aria-label={t.removeLink(name)}
          onClick={() => {
            remove.mutate(link.id, { onError })
          }}
        >
          <XIcon aria-hidden />
        </Button>
      </div>
    </li>
  )
}

/** One request to the proposals route with the browser's provider. */
function ProposeLinks({ projectId, requirementId }: { projectId: number; requirementId: number }) {
  const t = useT().requirementVerdicts
  const provider = useStoredProvider()
  const failureText = useProviderFailureText()
  const propose = useProposeLinks(projectId)

  if (!provider)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="m-0 text-[13px] text-muted-foreground">{t.proposeNoProvider}</p>
        <Button variant="outline" size="sm" asChild>
          <Link to="/settings">{t.openSettings}</Link>
        </Button>
      </div>
    )

  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{t.proposeText}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          disabled={propose.isPending}
          onClick={() => {
            propose.mutate({ requirementId, provider })
          }}
        >
          {propose.isPending ? <Spinner /> : <SparklesIcon aria-hidden />}
          {t.propose}
        </Button>
        <span role="status" className="text-[13px] text-muted-foreground">
          {propose.isPending && t.proposing}
          {propose.isSuccess && t.proposed(propose.data.proposed)}
        </span>
      </div>
      {propose.isError && (
        <Alert variant="destructive">
          <AlertTitle>{t.proposeFailed}</AlertTitle>
          <AlertDescription>{failureText(providerCallFailure(propose.error))}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}

/** A node linked by hand: its code key, checked by the API against the newest map (422). */
function AddLinkForm({ projectId, requirementId }: { projectId: number; requirementId: number }) {
  const t = useT().requirementVerdicts
  const add = useAddLink(projectId)
  const [refusal, setRefusal] = React.useState<string | null>(null)
  const form = useAppForm({
    defaultValues: { codeKey: '' },
    validators: {
      onSubmit: z.object({
        codeKey: z.string().trim().min(1, t.codeKeyRequired).max(CODE_KEY_MAX_LENGTH),
      }),
    },
    onSubmit: async ({ value, formApi }) => {
      setRefusal(null)
      try {
        await add.mutateAsync({ requirementId, codeKey: value.codeKey.trim() })
        toast.success(t.added)
        formApi.reset()
      } catch (error) {
        setRefusal(getErrorMessage(error, t.addFailed))
      }
    },
  })
  return (
    <form
      noValidate
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.AppForm>
        <div className="flex flex-wrap items-end gap-2">
          <form.AppField name="codeKey">
            {(field) => (
              <field.TextField
                label={t.addByKey}
                description={t.codeKeyHint}
                className="min-w-0 flex-1"
                autoComplete="off"
                spellCheck={false}
              />
            )}
          </form.AppField>
          <form.SubmitButton variant="outline" size="sm">
            {t.add}
          </form.SubmitButton>
        </div>
        {refusal && (
          <p role="alert" className="m-0 text-[13px] text-destructive">
            {refusal}
          </p>
        )}
      </form.AppForm>
    </form>
  )
}
