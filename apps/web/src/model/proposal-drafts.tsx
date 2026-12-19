// "Draft the texts" on a code map's pending proposal: the owner's own model (the provider this
// browser keeps) writes the names, descriptions and technologies its new elements and relations
// left empty, from the map's structure only, never the code; the texts land in the operations,
// still editable before an accept. Without a provider, it says why and where to choose one.
import { Link } from '@tanstack/react-router'
import { SparklesIcon } from 'lucide-react'
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { draftErrorMessage } from '@/lib/architecture-proposal-errors'
import type { Proposal, useDraftProposalTexts } from '@/lib/architecture-proposals'
import { useStoredProvider } from '@/lib/llm-provider'
import { useLocale, useT } from '@/lib/locale'
import { useProviderFailureText } from '@/llm/provider-failure'

export function ProposalDrafts({
  proposal,
  draft,
  locked,
}: {
  proposal: Pick<Proposal, 'id'>
  /** The card's own mutation, so that the card is locked while it runs. */
  draft: ReturnType<typeof useDraftProposalTexts>
  /** A decision of the card is being saved. */
  locked: boolean
}) {
  const t = useT().proposals
  const tr = t.drafts
  const { locale } = useLocale()
  const provider = useStoredProvider()
  const describeProvider = useProviderFailureText()
  const titleId = React.useId()
  const result = draft.data
  /** What the line beside the button says: the run, its outcome, else which model would run. */
  const status = (model: string) => {
    if (draft.isPending) return tr.drafting(model)
    if (result) return tr.result(result.drafted, result.dropped, result.omitted)
    return tr.withModel(model)
  }

  return (
    <section
      aria-labelledby={titleId}
      aria-busy={draft.isPending || undefined}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-dashed border-border bg-card px-3 py-2"
    >
      <p id={titleId} className="m-0 text-[13px] font-semibold text-foreground">
        {tr.title}
      </p>
      {provider ? (
        <>
          <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{tr.hint}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              disabled={draft.isPending || locked}
              onClick={() => {
                draft.mutate({
                  proposalId: proposal.id,
                  provider,
                  locale: locale === 'fr' ? 'fr' : 'en',
                })
              }}
            >
              {draft.isPending ? <Spinner /> : <SparklesIcon aria-hidden />}
              {tr.action}
            </Button>
            <span role="status" className="text-[13px] text-muted-foreground">
              {status(provider.model)}
            </span>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{tr.noProvider}</p>
          <Button variant="outline" size="sm" asChild>
            <Link to="/settings">{tr.openSettings}</Link>
          </Button>
        </div>
      )}
      {draft.isError && (
        <Alert variant="destructive">
          <AlertTitle>{tr.failed}</AlertTitle>
          <AlertDescription>{draftErrorMessage(draft.error, t, describeProvider)}</AlertDescription>
        </Alert>
      )}
    </section>
  )
}
