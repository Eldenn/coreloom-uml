// The CLI's browser login: `coreloom-uml login` shows a code and opens `/cli/login?code=…`, where
// the signed-in owner checks the code and answers. The key goes to the CLI, never to this page.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { client } from '@/lib/client'

export type CliLogin = Awaited<ReturnType<typeof client.api.cliLogins.show>>

const cliLoginKey = (userCode: string) => ['cli-logins', userCode] as const

export function useCliLogin(userCode: string | undefined) {
  return useQuery({
    queryKey: cliLoginKey(userCode ?? ''),
    queryFn: () => client.api.cliLogins.show({ params: { userCode: userCode ?? '' } }),
    enabled: Boolean(userCode),
    retry: false,
  })
}

export function useAnswerCliLogin(userCode: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { approved: boolean; write?: boolean }) =>
      client.api.cliLogins.answer({ params: { userCode }, body }),
    onSuccess: () => queryClient.removeQueries({ queryKey: cliLoginKey(userCode) }),
  })
}
