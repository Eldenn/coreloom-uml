// The pass of the owner's model on the names and sentences of the graph: offered only for the
// modules and processes that have none or whose code changed since (`missing`, `stale`), sent in
// batches within the API's limits, on the project's newest ready map, with the provider this
// browser keeps. Without one, it says why and where to choose it.
import { Link } from '@tanstack/react-router'
import { SparklesIcon } from 'lucide-react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { useWriteCodeGraphTexts } from '@/lib/code-graph'
import { type CodeGraphTexts, textBatches } from '@/lib/code-graph-view'
import { providerCallFailure, useStoredProvider } from '@/lib/llm-provider'
import { useLocale, useT } from '@/lib/locale'
import { useProviderFailureText } from '@/llm/provider-failure'

export function CodeTextsPass({ mapId, texts }: { mapId: number; texts: CodeGraphTexts }) {
  const t = useT().codeGraph.texts
  const { locale } = useLocale()
  const provider = useStoredProvider()
  const failureText = useProviderFailureText()
  const run = useWriteCodeGraphTexts(mapId)
  const batches = textBatches(texts)
  const count = batches.reduce(
    (sum, batch) => sum + batch.modules.length + batch.processes.length,
    0,
  )

  return (
    <section
      aria-labelledby="code-texts-title"
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id="code-texts-title" className="m-0 text-[13px] font-semibold text-foreground">
          {t.title}
        </h3>
        <p className="m-0 text-[13px] text-muted-foreground">
          {count === 0 ? t.upToDate : t.toWrite(count)}
        </p>
      </div>
      {count > 0 &&
        (provider ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              disabled={run.isPending}
              onClick={() => {
                run.mutate(
                  { provider, texts, locale: locale === 'fr' ? 'fr' : 'en' },
                  {
                    onSuccess: () => {
                      toast.success(t.done)
                    },
                  },
                )
              }}
            >
              {run.isPending ? <Spinner /> : <SparklesIcon aria-hidden />}
              {t.write}
            </Button>
            <span role="status" className="text-[13px] text-muted-foreground">
              {run.progress
                ? t.progress(run.progress.done, run.progress.total)
                : t.writeWith(provider.model)}
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{t.noProvider}</p>
            <Button variant="outline" size="sm" asChild>
              <Link to="/settings">{t.openSettings}</Link>
            </Button>
          </div>
        ))}
      {run.isError && (
        <Alert variant="destructive">
          <AlertTitle>{t.failed}</AlertTitle>
          <AlertDescription>{failureText(providerCallFailure(run.error))}</AlertDescription>
        </Alert>
      )}
    </section>
  )
}
