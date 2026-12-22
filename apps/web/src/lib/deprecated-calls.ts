// The calls the signed-in account still makes to deprecated surfaces (`GET
// /account/deprecated-calls`: a count and a last date each, never what was asked). What the Design
// tab draws from them is `deprecatedCallsSummary` (`deprecated-calls-summary.ts`).
import { useQuery } from '@tanstack/react-query'

import { client } from '@/lib/client'

/** The account's calls to deprecated surfaces; read only while `enabled`. */
export function useDeprecatedCalls(enabled: boolean) {
  return useQuery({
    queryKey: ['account', 'deprecated-calls'] as const,
    queryFn: async () => (await client.api.account.deprecatedCalls.index({})).calls,
    enabled,
  })
}
