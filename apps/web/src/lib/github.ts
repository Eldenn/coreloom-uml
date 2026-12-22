// Query and mutation hooks for the GitHub App: the user's connection (the repositories it reads
// for them), the separate one that lets their agents act on GitHub, and the repository a project
// follows on each push (the pattern of src/lib/query.ts).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { API_TOKENS_QUERY_KEY } from '@/lib/api-tokens'
import { client, TuyauError } from '@/lib/client'

export type GithubConnection = Awaited<ReturnType<typeof client.api.github.connection.show>>
export type GithubRepository = GithubConnection['repositories'][number]
export type GithubFollow = NonNullable<
  Awaited<ReturnType<typeof client.api.projects.codeMaps.follow.show>>['follow']
>
export type GithubAgentConnection = Awaited<
  ReturnType<typeof client.api.github.agentConnection.show>
>
export type GithubAgentRepository = Awaited<
  ReturnType<typeof client.api.github.agentConnection.repositories>
>['data'][number]
export type GithubConnectionTarget = 'install' | 'authorize'

/** The settings' section on the agents' connection: its id, and the page that lands on it. */
export const GITHUB_AGENTS_SECTION = 'github-agents'
export const GITHUB_AGENTS_PATH = `/settings#${GITHUB_AGENTS_SECTION}`

/** What the `state` of the agents' connection starts with, as the API writes it. */
export const AGENT_STATE_PREFIX = 'agent.'
/** Whether GitHub's callback page got the `state` of the agents' connection. */
export const isAgentState = (state: string | undefined) =>
  state?.startsWith(AGENT_STATE_PREFIX) ?? false

/** The answer that says the server has no key to keep the agents' authorization with. */
export const isAgentGithubUnavailable = (error: unknown) =>
  error instanceof TuyauError && error.status === 503

export const githubKeys = {
  connection: ['github', 'connection'] as const,
  /** Also the start of `agentRepositories`, read again with it. */
  agentConnection: ['github', 'agent-connection'] as const,
  agentRepositories: ['github', 'agent-connection', 'repositories'] as const,
  follows: ['github', 'follow'] as const,
  follow: (projectId: number) => ['github', 'follow', projectId] as const,
}

/** Whether the server has a GitHub App, and the repositories the user reaches through it. */
export function useGithubConnection() {
  return useQuery({
    queryKey: githubKeys.connection,
    queryFn: () => client.api.github.connection.show({}),
  })
}

/** The repositories an agent's key can be made for: those the owner's connection for agents reaches. */
export function useGithubAgentRepositories() {
  return useQuery({
    queryKey: githubKeys.agentRepositories,
    queryFn: async () => (await client.api.github.agentConnection.repositories({})).data,
    // Read again when the owner comes back from connecting GitHub in another tab.
    staleTime: 0,
    retry: false,
  })
}

/**
 * Opens GitHub: its page to install the App (or change its repositories), or its authorization
 * page, which comes back to `/github/callback` with a code. `state` carries on a connection
 * GitHub came back from without one (after an installation).
 */
export function useStartGithubConnection() {
  return useMutation({
    mutationFn: async (body: {
      target: GithubConnectionTarget
      returnTo?: string
      state?: string
    }) => {
      const { url } = await client.api.github.connection.start({ body })
      window.location.assign(url)
    },
  })
}

/** Hands GitHub's code to the API, which keeps the repositories the user reaches (no token). */
export function useCompleteGithubConnection() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { code: string; state: string }) =>
      client.api.github.connection.store({ body }),
    onSuccess: (connection) => {
      queryClient.setQueryData(githubKeys.connection, {
        available: connection.available,
        login: connection.login,
        repositories: connection.repositories,
      })
    },
  })
}

/** Forgets the user's repositories here; the App stays installed on GitHub. */
export function useDisconnectGithub() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => client.api.github.connection.destroy({}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['github'] }),
  })
}

/** Whether the user's agents can act on GitHub, and what keeps them from it. */
export function useGithubAgentConnection() {
  return useQuery({
    queryKey: githubKeys.agentConnection,
    queryFn: () => client.api.github.agentConnection.show({ retry: 0 }),
    // Nor by the HTTP client (`retry: 0`): the server already waits for GitHub, and a 503 stays one.
    retry: false,
  })
}

/**
 * Opens GitHub for the agents' connection, which comes back to its section of the settings.
 * `state` carries on a connection GitHub came back from without a code (after an installation).
 */
export function useStartGithubAgentConnection() {
  return useMutation({
    mutationFn: async ({ target, state }: { target: GithubConnectionTarget; state?: string }) => {
      const { url } = await client.api.github.agentConnection.start({
        body: state ? { target, state } : { target, returnTo: GITHUB_AGENTS_PATH },
      })
      window.location.assign(url)
    },
  })
}

/** Hands GitHub's code to the API, which keeps the authorization, encrypted. */
export function useCompleteGithubAgentConnection() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { code: string; state: string }) =>
      client.api.github.agentConnection.store({ body }),
    // Another GitHub account may have taken the place of the first, and ended its keys.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: githubKeys.agentConnection }),
        queryClient.invalidateQueries({ queryKey: API_TOKENS_QUERY_KEY }),
      ]),
  })
}

/**
 * Ends the authorization and deletes the agents' keys. GitHub ends it as a whole, and may tell the
 * server, which then forgets the code maps' repositories: everything read from GitHub is read again.
 */
export function useDisconnectGithubAgents() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => client.api.github.agentConnection.destroy({}),
    onSuccess: () => {
      // At once: were the next read to fail, the account would still look connected.
      queryClient.setQueryData<GithubAgentConnection>(
        githubKeys.agentConnection,
        (known) => known && { ...known, login: null, missingPermissions: [], problem: null },
      )
      void queryClient.invalidateQueries({ queryKey: ['github'] })
      void queryClient.invalidateQueries({ queryKey: API_TOKENS_QUERY_KEY })
    },
  })
}

/** The repository a project reads again on each push, or null. */
export function useGithubFollow(projectId: number, enabled = true) {
  return useQuery({
    queryKey: githubKeys.follow(projectId),
    queryFn: async () =>
      (await client.api.projects.codeMaps.follow.show({ params: { id: projectId } })).follow,
    enabled,
  })
}

export function useStopGithubFollow(projectId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => client.api.projects.codeMaps.follow.destroy({ params: { id: projectId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: githubKeys.follow(projectId) }),
  })
}

/** The connected repository a URL names, as the API matches it (GitHub names ignore case). */
export function connectedRepository(
  repositories: GithubRepository[],
  url: string,
): GithubRepository | undefined {
  const match = /github\.com\/([^/]+)\/([^/?#]+?)(?:\.git)?\/?$/i.exec(url.trim())
  if (!match) return undefined
  const owner = match[1].toLowerCase()
  const name = match[2].toLowerCase()
  return repositories.find(
    (repository) =>
      repository.owner.toLowerCase() === owner && repository.name.toLowerCase() === name,
  )
}
