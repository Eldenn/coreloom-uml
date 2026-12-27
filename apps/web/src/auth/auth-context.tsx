import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, use } from 'react'

import { client, TuyauError, type User } from '@/lib/client'
import { signOut } from '@/lib/coreloom-auth'

/** Query key for the current-user (`GET /auth/me`) query. */
export const ME_QUERY_KEY = ['auth', 'me'] as const

interface AuthState {
  user: User | null
  isLoading: boolean
  login: (email: string, password: string) => Promise<void>
  register: (email: string, password: string, fullName?: string) => Promise<void>
  logout: () => Promise<void>
  /**
   * Re-read the current user from the API (invalidates the me-query). Call after
   * a mutation that changes the user server-side (profile edit) or clears the
   * session (account deletion) — a `me` refused with a 401 resolves to `null`, not an error.
   */
  refresh: () => Promise<void>
}

/**
 * The current-user query, shared by `AuthProvider` and the signed-in layout's route guard
 * (`src/routes/_authed.tsx`). A failed `me` means "not signed in" and resolves to `null`
 * rather than throwing; someone already signed in stays so unless the API answers 401, since an API
 * that is briefly away must not close the page they work on.
 */
export const meQueryOptions = queryOptions({
  queryKey: ME_QUERY_KEY,
  queryFn: async ({ client: queryClient }): Promise<User | null> => {
    try {
      const { user } = await client.api.auth.me({})
      return user
    } catch (error) {
      if (error instanceof TuyauError && error.status === 401) return null
      return queryClient.getQueryData<User | null>(ME_QUERY_KEY) ?? null
    }
  },
})

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()

  const { data: user = null, isLoading } = useQuery(meQueryOptions)

  const loginMutation = useMutation({
    mutationFn: (vars: { email: string; password: string }) =>
      client.api.auth.login({ body: vars }),
    onSuccess: ({ user }) => queryClient.setQueryData(ME_QUERY_KEY, user),
  })

  const registerMutation = useMutation({
    mutationFn: (vars: { email: string; password: string; fullName?: string }) =>
      client.api.auth.register({ body: vars }),
    onSuccess: ({ user }) => queryClient.setQueryData(ME_QUERY_KEY, user),
  })

  const logoutMutation = useMutation({
    mutationFn: signOut,
    onSuccess: (address) => {
      queryClient.setQueryData(ME_QUERY_KEY, null)
      // Another site: the router cannot go there.
      if (address !== null) window.location.assign(address)
    },
  })

  const value: AuthState = {
    user,
    isLoading,
    login: async (email, password) => {
      await loginMutation.mutateAsync({ email, password })
    },
    register: async (email, password, fullName) => {
      await registerMutation.mutateAsync({ email, password, fullName })
    },
    logout: async () => {
      await logoutMutation.mutateAsync()
    },
    refresh: async () => {
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY })
    },
  }

  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth() {
  const context = use(AuthContext)
  if (!context) throw new Error('useAuth must be used within an AuthProvider')
  return context
}
