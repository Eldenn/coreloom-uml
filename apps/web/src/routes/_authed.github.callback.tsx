// Where GitHub sends the browser back: after its authorization page (`?code=…&state=…`, the
// GitHub App's callback URL), or after the App was installed or its repositories changed
// (`?installation_id=…&setup_action=…`, the App's setup URL), when the authorization follows. The
// code maps' connection and the agents' one share it: the `state` says which one GitHub answers.
// Without one, the App was changed from GitHub's own pages.
import type { UseMutationResult } from '@tanstack/react-query'
import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import * as React from 'react'
import { z } from 'zod'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { getErrorMessage } from '@/lib/client'
import { useFeatures } from '@/lib/feature-flags'
import {
  AGENT_STATE_PREFIX,
  GITHUB_AGENTS_PATH,
  GITHUB_AGENTS_SECTION,
  isAgentState,
  useCompleteGithubAgentConnection,
  useCompleteGithubConnection,
  useStartGithubAgentConnection,
  useStartGithubConnection,
} from '@/lib/github'
import { useT } from '@/lib/locale'

export const Route = createFileRoute('/_authed/github/callback')({
  validateSearch: z.object({
    code: z.string().optional().catch(undefined),
    state: z.string().optional().catch(undefined),
    setup_action: z.string().optional().catch(undefined),
  }),
  staticData: { crumb: (t) => t.github.callbackTitle },
  component: GithubCallbackPage,
})

/** What the page needs of either connection's last step. */
type Completion = Pick<
  UseMutationResult<{ returnTo: string }, Error, { code: string; state: string }>,
  'mutate' | 'error'
>

/** Whether a return without a `state` can only be about the agents; undefined until it is known. */
function useOnlyAgents(): boolean | undefined {
  const { data: flags, isPending } = useFeatures()
  if (isPending) return undefined
  return Boolean(flags?.['agent-github'] && flags['agent-tools'] && !flags['code-maps'])
}

function GithubCallbackPage() {
  const t = useT()
  const router = useRouter()
  const { code, state, setup_action: setupAction } = Route.useSearch()
  const navigate = Route.useNavigate()
  const forAgents = isAgentState(state)
  const onlyAgents = useOnlyAgents()
  const completeAgents = useCompleteGithubAgentConnection()
  const completeCodeMaps = useCompleteGithubConnection()
  const complete: Completion = forAgents ? completeAgents : completeCodeMaps
  const startAgents = useStartGithubAgentConnection()
  const startCodeMaps = useStartGithubConnection()
  const start = forAgents ? startAgents : startCodeMaps
  // GitHub's code is good once: the request is sent once, whatever React renders.
  const sent = React.useRef(false)

  React.useEffect(() => {
    if (sent.current) return
    const stateless = Boolean(setupAction) && !state
    if (stateless && onlyAgents === undefined) return
    sent.current = true
    if (stateless && onlyAgents) {
      // Their connection stands as it was: the section reads what the App may do now.
      router.history.replace(GITHUB_AGENTS_PATH)
      return
    }
    // A used code and state are worth nothing: what stays only says whose connection it was.
    const onError = () => {
      if (forAgents) void navigate({ search: { state: AGENT_STATE_PREFIX }, replace: true })
    }
    if (code && state) {
      complete.mutate(
        { code, state },
        { onSuccess: ({ returnTo }) => router.history.replace(returnTo), onError },
      )
    } else if (setupAction) {
      // Installed (or changed) on GitHub: the authorization lists what the user now reaches.
      start.mutate({ target: 'authorize', ...(state ? { state } : {}) }, { onError })
    }
  }, [code, state, setupAction, onlyAgents, forAgents, complete, start, router, navigate])

  const error = complete.error ?? start.error
  const empty = forAgents ? t.githubAgents.callbackEmpty : t.github.callbackEmpty
  const nothing = !(code && state) && !setupAction
  if (!error && !nothing) {
    return (
      <p role="status" className="flex items-center gap-2 text-muted-foreground">
        <Spinner /> {t.github.connecting}
      </p>
    )
  }
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <Alert variant="destructive">
        <AlertTitle>{t.github.callbackFailed}</AlertTitle>
        <AlertDescription>
          {error ? getErrorMessage(error, t.github.callbackFailed) : empty}
        </AlertDescription>
      </Alert>
      <Button className="w-fit" asChild>
        {forAgents ? (
          <Link to="/settings" hash={GITHUB_AGENTS_SECTION}>
            {t.githubApp.backToSettings}
          </Link>
        ) : (
          <Link to="/projects">{t.github.backToProjects}</Link>
        )}
      </Button>
    </div>
  )
}
