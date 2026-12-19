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
  const [refocus, setRefocus] = React.useState(0)
  const focusAfterLastRef = React.useRef(focusAfterLast)
  React.useEffect(() => {
    focusAfterLastRef.current = focusAfterLast
  })
  // Once a row went, decided from the list as it is now drawn: accepting one may take others of
  // the same code with it, and the last one takes the part (and its heading) away.
  React.useEffect(() => {
    if (refocus === 0) return
    if (heading.current) heading.current.focus()
    else focusAfterLastRef.current()
  }, [refocus])
  if (shown.length === 0) return null

  const label = (suggestion: CodeLinkSuggestion) =>
    elements.find((element) => element.id === suggestion.elementId)?.label ?? suggestion.elementKey
  const afterRow = () => {
    setRefocus((count) => count + 1)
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
                  update.mutate(
                    {
                      elementId: suggestion.elementId,
                      change: (current) => addPattern(current, suggestion.codeKey),
                    },
                    // After the suggestions were read again (the mutation awaits it).
                    { onSuccess: afterRow },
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
                  dismiss(suggestion)
                  afterRow()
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
