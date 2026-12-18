// The code of a node, read on demand at the map's commit and shown in coreloom-ui's
// HighlightedCodeViewer. Nothing of it is kept: the query is dropped as soon as the panel stops
// showing it (`useCodeSource`, `gcTime: 0`).
import { Alert, AlertDescription } from '@/components/ui/alert'
import { HighlightedCodeViewer } from '@/components/ui/highlighted-code-viewer'
import { Spinner } from '@/components/ui/spinner'
import { type CodeTarget, sourceRequest, useCodeSource } from '@/lib/code-graph'
import { pathLine } from '@/lib/code-graph-view'
import { useT } from '@/lib/locale'

function extensionOf(path: string): string | undefined {
  const name = path.split('/').at(-1) ?? ''
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1) : undefined
}

export function CodeSource({ mapId, target }: { mapId: number; target: CodeTarget | null }) {
  const t = useT().codeGraph.code
  return (
    <section aria-labelledby="code-source-title" className="flex min-w-0 flex-col gap-2">
      <h3 id="code-source-title" className="m-0 text-[13px] font-semibold text-foreground">
        {t.title}
      </h3>
      {target ? (
        <SourceBody mapId={mapId} target={target} />
      ) : (
        <p className="m-0 text-[13px] text-muted-foreground">{t.hint}</p>
      )}
    </section>
  )
}

function SourceBody({ mapId, target }: { mapId: number; target: CodeTarget }) {
  const t = useT().codeGraph.code
  const source = useCodeSource(mapId, sourceRequest(target))
  if (source.isPending)
    return (
      <p role="status" className="m-0 flex items-center gap-2 text-[13px] text-muted-foreground">
        <Spinner aria-hidden />
        {t.reading}
      </p>
    )
  if (source.isError)
    return (
      <Alert variant="destructive">
        <AlertDescription>{t.failed}</AlertDescription>
      </Alert>
    )
  if (source.data === null)
    return (
      <p role="status" className="m-0 text-[13px] text-muted-foreground">
        {t.reasons.unavailable}
      </p>
    )
  if (source.data.text === null)
    return (
      <p role="status" className="m-0 text-[13px] text-muted-foreground">
        {t.reasons[source.data.absence]}
      </p>
    )
  return (
    <HighlightedCodeViewer
      code={source.data.text}
      language={extensionOf(target.path)}
      title={pathLine(target.path, target.line)}
      startLine={source.data.from}
      {...(target.line ? { highlight: [target.line] } : {})}
      maxHeight="28rem"
    />
  )
}
