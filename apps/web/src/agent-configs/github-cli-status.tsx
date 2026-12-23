// On the GitHub CLI's card: whether the owner's GitHub is connected for their agents, and the
// commands that sign the container in. Both are needed before `gh` works there.
import { Link } from '@tanstack/react-router'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import {
  GITHUB_AGENTS_SECTION,
  isAgentGithubUnavailable,
  useGithubAgentConnection,
} from '@/lib/github'
import { useT } from '@/lib/locale'

export function GithubCliStatus() {
  const t = useT().githubAgents
  const connection = useGithubAgentConnection()
  return (
    <div className="flex flex-col items-start gap-1.5 text-[13px] text-muted-foreground">
      <ConnectionLine />
      <p className="m-0">
        {t.pullBefore} <Command>coreloom-uml pull</Command> {t.pullAfter}
      </p>
      <p className="m-0">
        {t.containerBefore} <Command>coreloom-uml login --github</Command> {t.containerAfter}
      </p>
      {connection.data?.localhostOnly && <p className="m-0 text-warning">{t.localhostOnly}</p>}
    </div>
  )
}

function Command({ children }: { children: string }) {
  return <code className="rounded-sm bg-secondary px-1 font-mono text-[0.9em]">{children}</code>
}

function ConnectionLine() {
  const t = useT().githubAgents
  const connection = useGithubAgentConnection()
  if (connection.isPending)
    return (
      <p role="status" className="m-0 flex items-center gap-2">
        <Spinner /> {t.loading}
      </p>
    )
  if (isAgentGithubUnavailable(connection.error)) return <p className="m-0">{t.unavailable}</p>
  if (connection.isLoadingError)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2">
        <span className="text-destructive">{t.loadFailed}</span>
        <Button
          variant="outline"
          size="sm"
          disabled={connection.isFetching}
          onClick={() => void connection.refetch()}
        >
          {t.retry}
        </Button>
      </div>
    )
  const { login, missingPermissions } = connection.data
  // Null when GitHub did not tell them: as much a reason to look as a missing one.
  if (login !== null && missingPermissions?.length === 0)
    return <p className="m-0">{t.connectedAs(login)}</p>
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-warning">{login === null ? t.notConnected : t.attention(login)}</span>
      <Button variant="outline" size="sm" asChild>
        <Link to="/settings" hash={GITHUB_AGENTS_SECTION}>
          {login === null ? t.connectInSettings : t.openSettings}
        </Link>
      </Button>
    </div>
  )
}
