// The "Code" block of an element's sheet (behind `architecture-agents`, `architecture-model` and
// `code-maps`): the code patterns the element holds, each removable, what they cover in the
// project's newest ready code map (counts, files, routes, and the patterns matching nothing
// there), an addition by search among that map's applications and domains, and the links
// suggested by name for this element (linked, or dismissed for that map).
import { PlusIcon, XIcon } from 'lucide-react'
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useT } from '@/lib/locale'
import type { ModelElement } from '@/lib/model'
import {
  addPattern,
  CODE_PATTERNS_MAX,
  type CodeCandidate,
  type CodeCoverage,
  codeLinksErrorMessage,
  type CodeLinkSuggestion,
  removePattern,
  useCodeCandidates,
  useElementCodeLinks,
  useShownSuggestions,
  useUpdateCodeLinks,
} from '@/lib/model-code-links'

/** How many files or routes show before the rest is asked for. */
const COLLAPSED_COUNT = 5

/** cmdk keeps every item, in the order they come: the API already searched and sorted them. */
const keepOrder = () => 1

type CodeText = ReturnType<typeof useT>['model']['codeLinks']

export function ElementCodeLinks({
  projectId,
  element,
  elements,
  focusSection,
}: {
  projectId: number
  element: { id: number; key: string; label: string }
  /** The model's elements: who holds a candidate already. */
  elements: readonly ModelElement[]
  /** A row went (removed, linked, dismissed): the focus goes back to the section. */
  focusSection: () => void
}) {
  const model = useT().model
  const t = model.codeLinks
  const links = useElementCodeLinks(projectId, element.id, true)
  const suggestions = useShownSuggestions(projectId, true)
  const update = useUpdateCodeLinks(projectId)
  const [picking, setPicking] = React.useState(false)

  if (links.isPending) return <Skeleton className="h-16 w-full" />
  if (links.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.loadFailed}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => void links.refetch()}>
            {model.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )

  const { patterns, coverage } = links.data
  const missing = new Set(coverage?.missing ?? [])
  const full = patterns.length >= CODE_PATTERNS_MAX
  const mine = suggestions.shown.filter((suggestion) => suggestion.elementId === element.id)
  const change = (next: (patterns: readonly string[]) => string[]) => {
    update.mutate({ elementId: element.id, change: next }, { onSuccess: focusSection })
  }

  return (
    <div className="flex flex-col gap-3" aria-busy={update.isPending || undefined}>
      {patterns.length === 0 ? (
        <p className="m-0 text-[14px] text-muted-foreground">{t.noPattern}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {patterns.map((pattern) => (
            <li
              key={pattern}
              className="flex items-center gap-2 rounded-md border border-border px-2 py-1 text-[14px]"
            >
              <code className="min-w-0 flex-1 font-mono text-[13px] break-all text-foreground">
                {pattern}
              </code>
              {missing.has(pattern) && <Badge variant="warning">{t.missing}</Badge>}
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={t.remove(pattern)}
                disabled={update.isPending}
                onClick={() => {
                  change((current) => removePattern(current, pattern))
                }}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {update.isError && (
        <p role="alert" className="m-0 text-[13px] text-destructive">
          {codeLinksErrorMessage(update.error, t)}
        </p>
      )}

      {coverage === null ? (
        <p className="m-0 text-[14px] text-muted-foreground">{t.noMap}</p>
      ) : (
        <>
          <div className="flex flex-col items-start gap-1">
            <Button
              variant="outline"
              size="sm"
              disabled={full}
              onClick={() => {
                setPicking(true)
              }}
            >
              <PlusIcon /> {t.add}
            </Button>
            {full && (
              <p className="m-0 text-[13px] text-muted-foreground">{t.full(CODE_PATTERNS_MAX)}</p>
            )}
          </div>
          {patterns.length > 0 && <Coverage coverage={coverage} t={t} />}
          <CandidatePicker
            projectId={projectId}
            element={element}
            elements={elements}
            open={picking}
            onOpenChange={setPicking}
          />
        </>
      )}

      {mine.length > 0 && (
        <ElementSuggestions
          suggestions={mine}
          busy={update.isPending}
          onAccept={(suggestion) => {
            change((current) => addPattern(current, suggestion.codeKey))
          }}
          onDismiss={(suggestion) => {
            suggestions.dismiss(suggestion)
            focusSection()
          }}
        />
      )}
    </div>
  )
}

/** What the patterns cover in the newest map: the counts, then the files and the routes. */
function Coverage({ coverage, t }: { coverage: CodeCoverage; t: CodeText }) {
  const { counts } = coverage
  const said = [
    t.counts.files(counts.files),
    t.counts.symbols(counts.symbols),
    t.counts.routes(counts.routes),
    t.counts.tables(counts.tables),
    t.counts.externals(counts.externals),
  ]
  return (
    <div className="flex flex-col gap-2">
      <h4 className="m-0 text-[13px] font-medium text-muted-foreground">{t.covers}</h4>
      <p className="m-0 text-[14px] text-foreground">{said.join(' · ')}</p>
      {coverage.files.length > 0 && (
        <CoveredList
          title={t.files}
          items={coverage.files.map((path) => ({ key: path, text: path }))}
          total={counts.files}
          t={t}
        />
      )}
      {coverage.routes.length > 0 && (
        <CoveredList
          title={t.routes}
          items={coverage.routes.map((route) => ({ key: route.key, text: route.name }))}
          total={counts.routes}
          t={t}
        />
      )}
    </div>
  )
}

/** A list of covered files or routes: the first few, the rest on demand, then what is not listed. */
function CoveredList({
  title,
  items,
  total,
  t,
}: {
  title: string
  items: { key: string; text: string }[]
  /** How many the map holds: the API lists a bounded number. */
  total: number
  t: CodeText
}) {
  const [open, setOpen] = React.useState(false)
  const id = React.useId()
  const head = items.slice(0, COLLAPSED_COUNT)
  const rest = items.slice(COLLAPSED_COUNT)
  const row = (item: { key: string; text: string }) => (
    <li key={item.key}>
      <code className="font-mono text-[12.5px] break-all text-foreground">{item.text}</code>
    </li>
  )
  const listClass = 'm-0 flex list-none flex-col gap-0.5 p-0'
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h5 id={id} className="m-0 text-[13px] font-medium text-muted-foreground">
        {title}
      </h5>
      <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-0.5">
        <ul className={listClass}>{head.map(row)}</ul>
        {rest.length > 0 && (
          <>
            <CollapsibleContent asChild>
              <ul className={listClass}>{rest.map(row)}</ul>
            </CollapsibleContent>
            <CollapsibleTrigger asChild>
              <Button variant="link" size="sm" className="h-auto self-start p-0">
                {open ? t.showFewer : t.showAll(items.length)}
              </Button>
            </CollapsibleTrigger>
          </>
        )}
      </Collapsible>
      {total > items.length && (rest.length === 0 || open) && (
        <p className="m-0 text-[13px] text-muted-foreground">{t.notListed(total - items.length)}</p>
      )}
    </section>
  )
}

/** This element's suggestions by name, each linked or dismissed. */
function ElementSuggestions({
  suggestions,
  busy,
  onAccept,
  onDismiss,
}: {
  suggestions: readonly CodeLinkSuggestion[]
  busy: boolean
  onAccept: (suggestion: CodeLinkSuggestion) => void
  onDismiss: (suggestion: CodeLinkSuggestion) => void
}) {
  const t = useT().model.codeLinks
  const id = React.useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <div className="flex flex-col gap-0.5">
        <h4 id={id} className="m-0 text-[13px] font-medium text-muted-foreground">
          {t.suggestions}
        </h4>
        <p className="m-0 text-[13px] text-muted-foreground">{t.suggestionsHint}</p>
      </div>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {suggestions.map((suggestion) => (
          <li
            key={suggestion.codeKey}
            className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border px-2 py-1 text-[14px]"
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <code className="font-mono text-[13px] break-all text-foreground">
                {suggestion.codeKey}
              </code>
              <span className="text-[12.5px] text-muted-foreground">
                {t.kinds[suggestion.kind]} · {t.reasons[suggestion.reason]}
              </span>
            </span>
            <Button
              variant="outline"
              size="sm"
              aria-label={t.acceptCode(suggestion.codeKey)}
              disabled={busy}
              onClick={() => {
                onAccept(suggestion)
              }}
            >
              {t.accept}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t.dismissCode(suggestion.codeKey)}
              disabled={busy}
              onClick={() => {
                onDismiss(suggestion)
              }}
            >
              {t.dismiss}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * The search among the newest map's applications and domains (`GET …/code-candidates?q=`, the API
 * searches and sorts). A candidate another element holds is said and cannot be picked; one this
 * element holds already neither.
 */
function CandidatePicker({
  projectId,
  element,
  elements,
  open,
  onOpenChange,
}: {
  projectId: number
  element: { id: number }
  elements: readonly ModelElement[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT().model.codeLinks
  const [search, setSearch] = React.useState('')
  const deferred = React.useDeferredValue(search.trim())
  const candidates = useCodeCandidates(projectId, deferred, open)
  const update = useUpdateCodeLinks(projectId)
  const rows = candidates.data?.candidates ?? []

  const setOpen = (next: boolean) => {
    if (!next) {
      setSearch('')
      update.reset()
    }
    onOpenChange(next)
  }
  const pick = (candidate: CodeCandidate) => {
    update.mutate(
      { elementId: element.id, change: (current) => addPattern(current, candidate.key) },
      {
        onSuccess: () => {
          setOpen(false)
        },
      },
    )
  }
  const held = (candidate: CodeCandidate) => {
    if (candidate.heldBy === null) return null
    if (candidate.heldBy === element.id) return t.heldHere
    const holder = elements.find((other) => other.id === candidate.heldBy)
    return holder ? t.heldBy(holder.label) : t.heldElsewhere
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title={t.pickerTitle}
      description={t.pickerDescription}
      filter={keepOrder}
    >
      <CommandInput placeholder={t.pickerSearch} value={search} onValueChange={setSearch} />
      <CommandList
        key={deferred}
        className="max-h-[min(60vh,28rem)]"
        aria-busy={update.isPending || candidates.isFetching || undefined}
      >
        <CommandGroup>
          {candidates.isPending && (
            <p className="m-0 flex items-center gap-2 px-2 py-4 text-[13px] text-muted-foreground">
              <Spinner /> {t.pickerLoading}
            </p>
          )}
          {candidates.isError && (
            <p className="m-0 px-2 py-4 text-[13px] text-destructive">{t.pickerFailed}</p>
          )}
          {candidates.isSuccess && rows.length === 0 && (
            <p className="m-0 px-2 py-4 text-[13px] text-muted-foreground">{t.pickerEmpty}</p>
          )}
          {rows.map((candidate) => {
            const holder = held(candidate)
            return (
              <CommandItem
                key={candidate.key}
                value={candidate.key}
                disabled={holder !== null || update.isPending}
                onSelect={() => {
                  pick(candidate)
                }}
                className="flex-col items-start gap-0.5"
              >
                <span className="flex w-full flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">{candidate.name}</span>
                  <Badge variant="outline">{t.kinds[candidate.kind]}</Badge>
                  {holder !== null && (
                    <Badge variant="secondary" className="ml-auto">
                      {holder}
                    </Badge>
                  )}
                </span>
                <span className="font-mono text-[11.5px] break-all text-muted-foreground">
                  {candidate.key}
                </span>
              </CommandItem>
            )
          })}
        </CommandGroup>
      </CommandList>
      {(candidates.data?.truncated ?? false) && (
        <p className="m-0 border-t border-border px-4 py-2 text-[12px] text-muted-foreground">
          {t.pickerTruncated}
        </p>
      )}
      {update.isError && (
        <p
          role="alert"
          className="m-0 border-t border-border px-4 py-2 text-[13px] text-destructive"
        >
          {codeLinksErrorMessage(update.error, t)}
        </p>
      )}
    </CommandDialog>
  )
}
