// Account and appearance settings. The default account (managed by the server configuration)
// keeps its email and password read-only: only its display name can change here.
import { PASSWORD_POLICY } from '@coreloom-uml/auth-policy'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { BookOpenIcon, InfoIcon } from 'lucide-react'
import * as React from 'react'
import { z } from 'zod'

import { EvalSettingsSection } from '@/agent-configs/eval-settings-section'
import { useAuth } from '@/auth/auth-context'
import { CliCommandList } from '@/cli/cli-commands'
import { type ApiKeyInput, ApiKeys } from '@/components/api-keys'
import { SettingsLayout } from '@/components/settings-layout'
import { SettingsRow, SettingsSection } from '@/components/settings-section'
import { AccentPicker, ThemeMenu } from '@/components/theme-toggle'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useAppForm } from '@/components/ui/form'
import { toast } from '@/components/ui/sonner'
import { AgentConnectionSection } from '@/github/agent-connection-section'
import { GithubAppSection } from '@/github/github-app-section'
import { API_TOKENS_QUERY_KEY } from '@/lib/api-tokens'
import { useAuthOptions } from '@/lib/auth-options'
import { connectCommands } from '@/lib/cli-commands'
import { apiBaseUrl, client } from '@/lib/client'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'
import { LlmProviderSection } from '@/llm/llm-provider-section'
import { ImportExportSection } from '@/transfers/import-export-section'
import { WebSearchSection } from '@/web-search/web-search-section'

export const Route = createFileRoute('/_authed/settings')({
  staticData: { crumb: (t) => t.nav.settings },
  component: SettingsPage,
})

function SettingsPage() {
  const t = useT()
  const { user } = useAuth()
  const codeMaps = useFeature('code-maps')
  const conventionEvals = useFeature('convention-evals')
  const agentTools = useFeature('agent-tools')
  const heading = React.useRef<HTMLHeadingElement>(null)
  if (!user) return null
  return (
    <SettingsLayout
      title={t.settings.title}
      headingRef={heading}
      description={t.settings.description}
      nav={[{ id: 'account', label: t.settings.account }]}
      active="account"
      className="max-w-5xl"
    >
      <ProfileSection />
      <SignInSettings managedByEnvironment={user.managedByEnvironment} />
      <ApiTokensSection />
      <SettingsSection title={t.cli.cardTitle} description={t.cli.connectText}>
        <CliCommandList commands={connectCommands(apiBaseUrl, { secrets: agentTools })} />
        <Button variant="outline" size="sm" className="w-fit" asChild>
          <Link to="/cli">
            <BookOpenIcon /> {t.cli.guideLink}
          </Link>
        </Button>
      </SettingsSection>
      <AgentConnectionSection onRemoved={() => heading.current?.focus()} />
      <LlmProviderSection />
      <ImportExportSection />
      {user.isAdmin && codeMaps ? <GithubAppSection /> : null}
      {user.isAdmin ? <WebSearchSection /> : null}
      {user.isAdmin && conventionEvals ? <EvalSettingsSection /> : null}
      <SettingsSection title={t.settings.appearance}>
        <SettingsRow label={t.settings.theme}>
          <ThemeMenu />
        </SettingsRow>
        <SettingsRow label={t.settings.accent}>
          <AccentPicker />
        </SettingsRow>
      </SettingsSection>
    </SettingsLayout>
  )
}

/** The password, unless it is kept elsewhere. */
function SignInSettings({ managedByEnvironment }: { managedByEnvironment: boolean }) {
  const t = useT()
  const { data: options } = useAuthOptions()
  if (!options) return null
  if (!options.coreloomAuth && !managedByEnvironment) return <PasswordSection />
  return (
    <Alert>
      <InfoIcon />
      <AlertDescription>
        {options.coreloomAuth ? t.settings.managedByCoreloomAuth : t.settings.managed}
      </AlertDescription>
    </Alert>
  )
}

function ProfileSection() {
  const t = useT()
  const { user, refresh } = useAuth()
  const { data: options } = useAuthOptions()
  const managed = (user?.managedByEnvironment ?? false) || (options?.coreloomAuth ?? true)
  const save = useMutation({
    mutationFn: (body: { fullName: string | null; email?: string }) =>
      client.api.account.updateProfile({ body }),
  })
  const form = useAppForm({
    defaultValues: { fullName: user?.fullName ?? '', email: user?.email ?? '' },
    validators: {
      onSubmit: z.object({
        fullName: z.string().max(255),
        email: z.email(t.settings.emailInvalid),
      }),
    },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        fullName: value.fullName.trim() || null,
        ...(managed ? {} : { email: value.email.trim().toLowerCase() }),
      })
      await refresh()
      toast.success(t.settings.saved)
    },
  })
  return (
    <SettingsSection title={t.settings.profile} description={t.settings.profileHint} form={form}>
      <form.AppField name="fullName">
        {(field) => <field.TextField label={t.settings.name} autoComplete="name" />}
      </form.AppField>
      <form.AppField name="email">
        {(field) => (
          <field.TextField
            label={t.settings.email}
            type="email"
            autoComplete="email"
            disabled={managed}
          />
        )}
      </form.AppField>
    </SettingsSection>
  )
}

function PasswordSection() {
  const t = useT()
  const change = useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) =>
      client.api.account.changePassword({ body }),
  })
  const form = useAppForm({
    defaultValues: { currentPassword: '', newPassword: '' },
    validators: {
      onSubmit: z.object({
        currentPassword: z.string().min(1, t.settings.currentPasswordRequired),
        newPassword: z.string().min(PASSWORD_POLICY.minLength, t.settings.passwordHint),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await change.mutateAsync(value)
      } catch {
        toast.error(t.settings.wrongPassword)
        return
      }
      form.reset()
      toast.success(t.settings.passwordChanged)
    },
  })
  return (
    <SettingsSection title={t.settings.password} description={t.settings.passwordHint} form={form}>
      <form.AppField name="currentPassword">
        {(field) => (
          <field.PasswordField label={t.settings.currentPassword} autoComplete="current-password" />
        )}
      </form.AppField>
      <form.AppField name="newPassword">
        {(field) => (
          <field.PasswordField label={t.settings.newPassword} autoComplete="new-password" />
        )}
      </form.AppField>
    </SettingsSection>
  )
}

/** API keys (tokens) for scripts and agents: listed, created (secret shown once) and revoked. */
function ApiTokensSection() {
  const t = useT()
  const agentTools = useFeature('agent-tools')
  const queryClient = useQueryClient()
  const tokens = useQuery({
    queryKey: API_TOKENS_QUERY_KEY,
    queryFn: () => client.api.account.apiTokens.index({}),
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey: API_TOKENS_QUERY_KEY })
  const create = useMutation({
    mutationFn: (input: ApiKeyInput) =>
      client.api.account.apiTokens.store({
        body: {
          name: input.name,
          abilities: input.scopes as ('read' | 'write' | 'secrets')[],
          expiresInDays: input.expiresInDays,
        },
      }),
    onSuccess: refresh,
  })
  const revoke = useMutation({
    mutationFn: (id: number) => client.api.account.apiTokens.destroy({ params: { id } }),
    onSuccess: async () => {
      await refresh()
      toast.success(t.settings.apiTokenRevoked)
    },
    onError: () => toast.error(t.settings.apiTokenRevokeFailed),
  })

  return (
    <ApiKeys
      description={t.settings.apiTokensHint}
      scopes={[
        { value: 'read', label: t.settings.scopeRead, description: t.settings.scopeReadHint },
        { value: 'write', label: t.settings.scopeWrite, description: t.settings.scopeWriteHint },
        // Given alone (the API refuses it with another ability): the CLI's key for the values
        // of the agent tools' variables, which an agent's own key must never read.
        ...(agentTools
          ? [
              {
                value: 'secrets',
                label: t.settings.scopeSecrets,
                description: t.settings.scopeSecretsHint,
                exclusive: true,
              },
            ]
          : []),
      ]}
      keys={(tokens.data?.data ?? []).map((token) => ({
        id: String(token.id),
        name: token.name,
        prefix: token.prefix,
        last4: token.hint,
        // Not among the form's scopes: `coreloom-uml login --github` makes these keys.
        scopes: token.abilities.map((ability) =>
          ability === 'github' ? t.settings.scopeGithub : ability,
        ),
        detail: token.github
          ? t.settings.apiTokenGithub(
              token.github.project.name,
              `${token.github.repository.owner}/${token.github.repository.name}`,
            )
          : undefined,
        createdAt: new Date(token.createdAt),
        lastUsedAt: token.lastUsedAt ? new Date(token.lastUsedAt) : undefined,
        expiresAt: token.expiresAt ? new Date(token.expiresAt) : undefined,
      }))}
      onCreate={async (input) => {
        try {
          const { secret } = await create.mutateAsync(input)
          return { secret }
        } catch (error) {
          toast.error(t.settings.apiTokenCreateFailed)
          throw error
        }
      }}
      onRevoke={(id) => revoke.mutate(Number(id))}
    />
  )
}
