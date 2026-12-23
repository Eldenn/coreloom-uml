// Settings, "GitHub for your agents": the connection that lets the owner's coding agents act on
// GitHub in their name, apart from the code maps' one, which only reads. What it allows is said
// before leaving for GitHub. Connecting is behind `agent-github` and `agent-tools`; a connection
// stays shown, and can be ended, whatever GitHub answers and whatever the flags.
import { useLocation } from '@tanstack/react-router'
import { ExternalLinkIcon, InfoIcon, TriangleAlertIcon, UnplugIcon } from 'lucide-react'
import * as React from 'react'

import { useAuth } from '@/auth/auth-context'
import { SettingsSection } from '@/components/settings-section'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { getErrorMessage } from '@/lib/client'
import { useFeature, useFeatures } from '@/lib/feature-flags'
import {
  GITHUB_AGENTS_SECTION,
  type GithubAgentConnection,
  type GithubConnectionTarget,
  isAgentGithubUnavailable,
  useDisconnectGithubAgents,
  useGithubAgentConnection,
  useStartGithubAgentConnection,
} from '@/lib/github'
import { useGithubApp } from '@/lib/github-app'
import { useT } from '@/lib/locale'

const GITHUB_APPS_URL = 'https://github.com/settings/apps'
const GITHUB_INSTALLATIONS_URL = 'https://github.com/settings/installations'
const GITHUB_AUTHORIZATIONS_URL = 'https://github.com/settings/apps/authorizations'

export function AgentConnectionSection({
  onRemoved,
}: {
  /** Moves the focus once the section went away with the connection. */
  onRemoved: () => void
}) {
  const { data: flags } = useFeatures()
  const connection = useGithubAgentConnection()
  const disconnect = useDisconnectGithubAgents()
  const section = React.useRef<HTMLElement>(null)
  if (!flags) return null
  const enabled = flags['agent-github'] && flags['agent-tools']
  const login = connection.data?.login ?? null
  const unconfirmed = disconnect.data?.revoked === false
  if (!enabled && login === null && !unconfirmed) return null
  const disconnectButton = (
    <DisconnectButton
      disconnect={disconnect}
      onDisconnected={() => (section.current ? section.current.focus() : onRemoved())}
    />
  )
  return (
    <Section ref={section}>
      {unconfirmed && <Unconfirmed />}
      {enabled && <ConnectionBody connection={connection} disconnectButton={disconnectButton} />}
      {!enabled && login !== null && (
        <TurnedOff login={login} disconnectButton={disconnectButton} />
      )}
    </Section>
  )
}

function Section({
  ref,
  children,
}: {
  ref: React.RefObject<HTMLElement | null>
  children: React.ReactNode
}) {
  const t = useT().githubAgents
  const wanted = useLocation({ select: ({ hash }) => hash === GITHUB_AGENTS_SECTION })

  // The section shows once the feature flags or the connection are read, too late for the router to
  // scroll to it.
  React.useEffect(() => {
    if (!wanted) return
    ref.current?.scrollIntoView()
    ref.current?.focus({ preventScroll: true })
  }, [wanted, ref])

  return (
    <section
      ref={ref}
      id={GITHUB_AGENTS_SECTION}
      aria-label={t.title}
      tabIndex={-1}
      className="scroll-mt-20 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
    >
      <SettingsSection title={t.title} description={t.description}>
        {children}
      </SettingsSection>
    </section>
  )
}

/** A stored connection while a flag is off: it can be ended, and nothing else. */
function TurnedOff({
  login,
  disconnectButton,
}: {
  login: string
  disconnectButton: React.ReactNode
}) {
  const t = useT().githubAgents
  return (
    <>
      <ConnectedAs login={login} />
      <p className="m-0 text-[13px] text-fg-secondary">{t.turnedOff}</p>
      <div className="flex">{disconnectButton}</div>
    </>
  )
}

function ConnectedAs({ login }: { login: string }) {
  const t = useT().githubAgents
  return <p className="m-0 text-[14px] font-medium text-foreground">{t.connectedAs(login)}</p>
}

function ConnectionBody({
  connection,
  disconnectButton,
}: {
  connection: ReturnType<typeof useGithubAgentConnection>
  disconnectButton: React.ReactNode
}) {
  const t = useT().githubAgents
  const { data, error } = connection
  const checkAgain = (
    <Button
      variant="outline"
      size="sm"
      disabled={connection.isFetching}
      onClick={() => void connection.refetch()}
    >
      {error ? t.retry : t.checkAgain}
    </Button>
  )
  if (connection.isPending)
    return (
      <p role="status" className="m-0 flex items-center gap-2 text-[13px] text-muted-foreground">
        <Spinner /> {t.loading}
      </p>
    )
  return (
    <>
      {error && <LoadFailed error={error} action={checkAgain} />}
      {data && (
        <Connection connection={data} checkAgain={checkAgain} disconnectButton={disconnectButton} />
      )}
    </>
  )
}

function Connection({
  connection,
  checkAgain,
  disconnectButton,
}: {
  connection: GithubAgentConnection
  checkAgain: React.ReactNode
  disconnectButton: React.ReactNode
}) {
  const t = useT().githubAgents
  const { available, login } = connection
  if (login !== null)
    return (
      <>
        <ConnectedAs login={login} />
        <Rights connection={connection} action={checkAgain} />
        <Allowed />
        <div className="flex flex-wrap gap-2">
          {available && <ConnectButtons connected />}
          {disconnectButton}
        </div>
      </>
    )
  if (available)
    return (
      <>
        <Allowed />
        <div className="flex flex-wrap gap-2">
          <ConnectButtons connected={false} />
        </div>
      </>
    )
  return (
    <Alert>
      <InfoIcon />
      <AlertTitle>{t.noApp}</AlertTitle>
      <AlertDescription>{t.noAppText}</AlertDescription>
    </Alert>
  )
}

function LoadFailed({ error, action }: { error: Error; action: React.ReactNode }) {
  const t = useT().githubAgents
  const unavailable = isAgentGithubUnavailable(error)
  return (
    <Alert variant={unavailable ? 'default' : 'destructive'}>
      <AlertTitle>{unavailable ? t.unavailable : t.loadFailed}</AlertTitle>
      <AlertDescription>
        {unavailable ? t.unavailableText : getErrorMessage(error, t.loadFailed)}
        {action}
      </AlertDescription>
    </Alert>
  )
}

/** GitHub did not say the authorization ended: the owner checks there. */
function Unconfirmed() {
  const t = useT().githubAgents
  return (
    <Alert variant="warning">
      <TriangleAlertIcon />
      <AlertTitle>{t.unconfirmed}</AlertTitle>
      <AlertDescription>
        {t.unconfirmedText}
        <GithubLink href={GITHUB_AUTHORIZATIONS_URL}>{t.openAuthorizations}</GithubLink>
      </AlertDescription>
    </Alert>
  )
}

/** What connecting gives, read before the buttons that leave for GitHub. */
function Allowed() {
  const t = useT()
  return (
    <div className="text-[13px] text-fg-secondary">
      <p className="m-0">{t.githubAgents.allows}</p>
      <ul className="my-2 list-disc pl-5">
        {t.cliLogin.github.rights.map((right) => (
          <li key={right}>{right}</li>
        ))}
      </ul>
      <p className="m-0">{t.githubAgents.kept}</p>
    </div>
  )
}

/** The rights the App lacks and how to give them, or why they could not be read. */
function Rights({
  connection: { available, missingPermissions, problem },
  action,
}: {
  connection: GithubAgentConnection
  action: React.ReactNode
}) {
  const t = useT().githubAgents
  if (!available || problem !== null || missingPermissions === null) {
    const reason = available ? (problem ?? 'unreachable') : 'noApp'
    return (
      <Alert variant="warning">
        <TriangleAlertIcon />
        <AlertTitle>{t.notChecked}</AlertTitle>
        <AlertDescription>
          {t.problems[reason]}
          {action}
        </AlertDescription>
      </Alert>
    )
  }
  if (missingPermissions.length === 0)
    return <p className="m-0 text-[13px] text-muted-foreground">{t.rightsComplete}</p>
  return <MissingRights missing={missingPermissions} action={action} />
}

function MissingRights({ missing, action }: { missing: string[]; action: React.ReactNode }) {
  const t = useT().githubAgents
  const { user } = useAuth()
  const codeMaps = useFeature('code-maps')
  // Only the admin may read it: it names the App's own page, which an organization may hold.
  const app = useGithubApp(codeMaps && user?.isAdmin === true)
  const names: Partial<Record<string, string>> = t.rightNames
  return (
    <Alert variant="warning">
      <TriangleAlertIcon />
      <AlertTitle>{t.missing}</AlertTitle>
      <AlertDescription>
        <p className="m-0">{t.missingText}</p>
        <ul className="m-0 list-disc pl-5">
          {missing.map((right) => (
            <li key={right}>{names[right] ?? right}</li>
          ))}
        </ul>
        <ol className="m-0 flex list-decimal flex-col gap-2 pl-5">
          <li>
            <p className="m-0">{t.changeRights}</p>
            <GithubLink href={app.data?.app?.settingsUrl ?? GITHUB_APPS_URL}>
              {t.openApps}
            </GithubLink>
          </li>
          <li>
            <p className="m-0">{t.acceptRights}</p>
            <GithubLink href={GITHUB_INSTALLATIONS_URL}>{t.openInstallations}</GithubLink>
          </li>
        </ol>
        {action}
      </AlertDescription>
    </Alert>
  )
}

function GithubLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Button
      variant="link"
      size="sm"
      className="h-auto py-1 whitespace-normal has-[>svg]:px-0"
      asChild
    >
      <a href={href} target="_blank" rel="noreferrer">
        {children} <ExternalLinkIcon />
      </a>
    </Button>
  )
}

function ConnectButtons({ connected }: { connected: boolean }) {
  const t = useT()
  const open = useStartGithubAgentConnection()
  const go = (target: GithubConnectionTarget) =>
    open.mutate(
      { target },
      { onError: (error) => toast.error(getErrorMessage(error, t.code.githubConnectFailed)) },
    )
  return (
    <>
      <Button
        size="sm"
        variant={connected ? 'outline' : 'default'}
        disabled={open.isPending}
        onClick={() => go('authorize')}
      >
        <ExternalLinkIcon /> {connected ? t.githubAgents.connectAgain : t.code.githubConnect}
      </Button>
      <Button size="sm" variant="outline" disabled={open.isPending} onClick={() => go('install')}>
        <ExternalLinkIcon /> {connected ? t.code.githubAddRepositories : t.code.githubInstall}
      </Button>
    </>
  )
}

function DisconnectButton({
  disconnect,
  onDisconnected,
}: {
  disconnect: ReturnType<typeof useDisconnectGithubAgents>
  /** Moves the focus: this button goes away with the connection. */
  onDisconnected: () => void
}) {
  const t = useT()
  const [open, setOpen] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null)
  const confirm = () =>
    disconnect.mutate(undefined, {
      onSuccess: ({ revoked }) => {
        if (revoked) toast.success(t.code.githubDisconnected)
      },
      onError: (error) => toast.error(getErrorMessage(error, t.githubAgents.disconnectFailed)),
      onSettled: () => setOpen(false),
    })
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!disconnect.isPending) setOpen(next)
      }}
    >
      <AlertDialogTrigger asChild>
        <Button ref={trigger} size="sm" variant="ghost">
          <UnplugIcon /> {t.code.githubDisconnect}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (trigger.current?.isConnected) trigger.current.focus()
          else onDisconnected()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t.githubAgents.disconnectTitle}</AlertDialogTitle>
          <AlertDialogDescription>{t.githubAgents.disconnectText}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={disconnect.isPending}>
            {t.githubAgents.cancel}
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={disconnect.isPending}
            onClick={(event) => {
              // Stays open until the server answers, so the focus is never lost on the way.
              event.preventDefault()
              confirm()
            }}
          >
            {disconnect.isPending && <Spinner className="text-current" />}
            {t.code.githubDisconnect}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
