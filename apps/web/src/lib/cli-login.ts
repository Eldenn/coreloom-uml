// The CLI's browser login: `coreloom-uml login` shows a code and opens `/cli/login?code=…`, where
// the signed-in owner checks the code and answers. The key goes to the CLI, never to this page.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { client } from '@/lib/client'

export type CliLogin = Awaited<ReturnType<typeof client.api.cliLogins.show>>

interface CliLoginAnswer {
  approved: boolean
  write?: boolean
  /** What a GitHub login is approved with, and no other. */
  github?: { repositoryId: number; gitName: string; gitEmail: string }
}

const cliLoginKey = (userCode: string) => ['cli-logins', userCode] as const

export function useCliLogin(userCode: string | undefined) {
  return useQuery({
    queryKey: cliLoginKey(userCode ?? ''),
    queryFn: () => client.api.cliLogins.show({ params: { userCode: userCode ?? '' } }),
    enabled: Boolean(userCode),
    retry: false,
    // A read that fails as the tab comes back would take the form away, with what was typed.
    refetchOnWindowFocus: false,
  })
}

export function useAnswerCliLogin(userCode: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: CliLoginAnswer) =>
      client.api.cliLogins.answer({ params: { userCode }, body }),
    onSuccess: () => queryClient.removeQueries({ queryKey: cliLoginKey(userCode) }),
  })
}
