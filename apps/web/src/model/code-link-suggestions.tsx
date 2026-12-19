// The Model tab's "Suggested links to code" (behind `architecture-agents`, `architecture-model`
// and `code-maps`): every link the newest code map suggests by name for the project's elements,
// each linked or dismissed one by one (never all at once); a dismissed one is not offered again
// for that map. Nothing while a flag is off or no suggestion is left.
import * as React from 'react'

import { Button } from '@/components/ui/button'
import { useT } from '@/lib/locale'
import type { ModelElement } from '@/lib/model'
import {
  addPattern,
  codeLinksErrorMessage,
  type CodeLinkSuggestion,
  suggestionId,
  useCodeLinksEnabled,
  useShownSuggestions,
  useUpdateCodeLinks,
} from '@/lib/model-code-links'

export function CodeLinkSuggestions({
  projectId,
  elements,
  focusAfterLast,
}: {
  projectId: number
  elements: readonly ModelElement[]
  /** The last suggestion went, and the part with it: where the focus goes. */
  focusAfterLast: () => void
}) {
  const enabled = useCodeLinksEnabled()
  if (!enabled) return null
  return (
    <SuggestionList projectId={projectId} elements={elements} focusAfterLast={focusAfterLast} />
  )
}

function SuggestionList({
  projectId,
  elements,
  focusAfterLast,
}: {
  projectId: number
  elements: readonly ModelElement[]
  focusAfterLast: () => void
}) {
  const t = useT().model.codeLinks
  const headingId = React.useId()
  const heading = React.useRef<HTMLHeadingElement>(null)
  const { shown, truncated, dismiss } = useShownSuggestions(projectId, true)
  const update = useUpdateCodeLinks(projectId)
  if (shown.length === 0) return null

  const label = (suggestion: CodeLinkSuggestion) =>
    elements.find((element) => element.id === suggestion.elementId)?.label ?? suggestion.elementKey
  const afterRow = (wasLast: boolean) => {
    if (wasLast) focusAfterLast()
    else heading.current?.focus()
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h2
          id={headingId}
          ref={heading}
          tabIndex={-1}
          className="m-0 rounded-sm font-semibold text-base text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          {t.panel.title}
        </h2>
        <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{t.panel.hint}</p>
      </div>
      {update.isError && (
        <p role="alert" className="m-0 text-[13px] text-destructive">
          {codeLinksErrorMessage(update.error, t)}
        </p>
      )}
      <ul
        className="m-0 flex max-h-80 list-none flex-col gap-1 overflow-y-auto p-0"
        aria-busy={update.isPending || undefined}
      >
        {shown.map((suggestion) => {
          const element = label(suggestion)
          return (
            <li
              key={suggestionId(suggestion)}
              className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border px-2 py-1 text-[14px]"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="break-all text-foreground">
                  {t.panel.pair(element, suggestion.codeKey)}
                </span>
                <span className="text-[12.5px] text-muted-foreground">
                  {t.kinds[suggestion.kind]} · {t.reasons[suggestion.reason]}
                </span>
              </span>
              <Button
                variant="outline"
                size="sm"
                aria-label={t.panel.accept(element, suggestion.codeKey)}
                disabled={update.isPending}
                onClick={() => {
                  const wasLast = shown.length === 1
                  update.mutate(
                    {
                      elementId: suggestion.elementId,
                      change: (current) => addPattern(current, suggestion.codeKey),
                    },
                    {
                      onSuccess: () => {
                        afterRow(wasLast)
                      },
                    },
                  )
                }}
              >
                {t.accept}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-label={t.panel.dismiss(element, suggestion.codeKey)}
                disabled={update.isPending}
                onClick={() => {
                  const wasLast = shown.length === 1
                  dismiss(suggestion)
                  afterRow(wasLast)
                }}
              >
                {t.dismiss}
              </Button>
            </li>
          )
        })}
      </ul>
      {truncated && <p className="m-0 text-[13px] text-muted-foreground">{t.panel.truncated}</p>}
    </section>
  )
}
