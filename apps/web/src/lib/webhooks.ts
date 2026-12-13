// Query and mutation hooks for a project's outbound webhooks (behind `architecture-agents`): its
// endpoints (at most five, one page reads them all) and each one's delivery log, paginated.
//
// The signing secret is answered by the creation and the regeneration only. It never enters
// TanStack's caches: those mutations hand it to the caller's `reveal` callback and resolve with the
// endpoint alone, so neither a query nor a mutation's state ever holds it.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { client, TuyauError } from '@/lib/client'
import {
  isPendingDelivery,
  type Webhook,
  WEBHOOK_LIMITS,
  type WebhookDelivery,
  type WebhookSubscribableEvent,
} from '@/lib/webhook-status'

type DeliveriesPage = Awaited<ReturnType<typeof client.api.projects.webhooks.deliveries.index>>

/** Deliveries per page of the log. */
export const DELIVERIES_PER_PAGE = 10

/** While a delivery of the page shown is queued or retrying, the log is read again this often. */
const PENDING_POLL_MS = 3_000

export const webhookKeys = {
  all: ['webhooks'] as const,
  project: (projectId: number) => [...webhookKeys.all, projectId] as const,
  list: (projectId: number) => [...webhookKeys.project(projectId), 'list'] as const,
  deliveries: (projectId: number, webhookId: number) =>
    [...webhookKeys.project(projectId), 'deliveries', webhookId] as const,
  deliveriesPage: (projectId: number, webhookId: number, page: number) =>
    [...webhookKeys.deliveries(projectId, webhookId), page] as const,
}

export function useWebhooks(projectId: number) {
  return useQuery({
    queryKey: webhookKeys.list(projectId),
    queryFn: async () =>
      (
        await client.api.projects.webhooks.index({
          params: { id: projectId },
          query: { perPage: WEBHOOK_LIMITS.perProject },
        })
      ).data,
  })
}

/**
 * One page of an endpoint's delivery log, newest first. Read again while one of its deliveries
 * is still on its way; once one settles, the endpoints are read again too, since a failure counts
 * toward disabling its endpoint.
 */
export function useWebhookDeliveries(projectId: number, webhookId: number, page: number) {
  const queryClient = useQueryClient()
  const queryKey = webhookKeys.deliveriesPage(projectId, webhookId, page)
  return useQuery({
    queryKey,
    queryFn: async () => {
      const before = queryClient.getQueryData<DeliveriesPage>(queryKey)
      const after = await client.api.projects.webhooks.deliveries.index({
        params: { id: projectId, webhookId },
        query: { page, perPage: DELIVERIES_PER_PAGE },
      })
      if (pendingCount(before) > pendingCount(after))
        void queryClient.invalidateQueries({ queryKey: webhookKeys.list(projectId) })
      return after
    },
    placeholderData: keepPreviousData,
    refetchInterval: (query) => (pendingCount(query.state.data) > 0 ? PENDING_POLL_MS : false),
  })
}

function pendingCount(page: DeliveriesPage | undefined): number {
  return page?.data.filter((delivery) => isPendingDelivery(delivery.status)).length ?? 0
}

export interface WebhookFields {
  url: string
  events: WebhookSubscribableEvent[]
}

/** Creates an endpoint; its secret goes to `reveal` and nowhere else. */
export function useCreateWebhook(projectId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      reveal,
      ...body
    }: WebhookFields & { reveal: (secret: string) => void }): Promise<Webhook> => {
      const { webhook, secret } = await client.api.projects.webhooks.store({
        params: { id: projectId },
        body,
      })
      reveal(secret)
      return webhook
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: webhookKeys.list(projectId) }),
  })
}

/** Changes an endpoint's URL or events, or switches it on or off. */
export function useUpdateWebhook(projectId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      webhookId,
      ...body
    }: Partial<WebhookFields> & { webhookId: number; active?: boolean }) =>
      client.api.projects.webhooks.update({ params: { id: projectId, webhookId }, body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: webhookKeys.project(projectId) }),
  })
}

export function useDeleteWebhook(projectId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (webhookId: number) =>
      client.api.projects.webhooks.destroy({ params: { id: projectId, webhookId } }),
    onSuccess: (_, webhookId) => {
      queryClient.removeQueries({ queryKey: webhookKeys.deliveries(projectId, webhookId) })
      return queryClient.invalidateQueries({ queryKey: webhookKeys.list(projectId) })
    },
  })
}

/** Replaces an endpoint's secret; the new one goes to `reveal` and nowhere else. */
export function useRegenerateWebhookSecret(projectId: number) {
  return useMutation({
    mutationFn: async ({
      webhookId,
      reveal,
    }: {
      webhookId: number
      reveal: (secret: string) => void
    }): Promise<Webhook> => {
      const { webhook, secret } = await client.api.projects.webhooks.secret({
        params: { id: projectId, webhookId },
      })
      reveal(secret)
      return webhook
    },
  })
}

/** Sends a `ping` to an endpoint (the Test button). */
export function usePingWebhook(projectId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (webhookId: number): Promise<{ delivery: WebhookDelivery }> =>
      client.api.projects.webhooks.ping({ params: { id: projectId, webhookId } }),
    onSuccess: (_, webhookId) =>
      queryClient.invalidateQueries({ queryKey: webhookKeys.deliveries(projectId, webhookId) }),
  })
}

/** Sends a delivery again: same delivery id, attempts from zero. */
export function useResendDelivery(projectId: number, webhookId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (deliveryId: number): Promise<{ delivery: WebhookDelivery }> =>
      client.api.projects.webhooks.deliveries.resend({
        params: { id: projectId, webhookId, deliveryId },
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: webhookKeys.deliveries(projectId, webhookId) }),
  })
}

/** Why the API refused a URL (`422 { error: { field: 'url', reason } }`), never its own words. */
export type WebhookUrlRefusal = 'invalid_url' | 'denied_address' | 'network'

const URL_REFUSALS: ReadonlySet<string> = new Set<WebhookUrlRefusal>([
  'invalid_url',
  'denied_address',
  'network',
])

export function webhookUrlRefusal(error: unknown): WebhookUrlRefusal | null {
  if (!(error instanceof TuyauError) || error.status !== 422) return null
  const body = error.response as { error?: { field?: string; reason?: string } } | undefined
  const reason = body?.error?.reason
  return body?.error?.field === 'url' && reason !== undefined && URL_REFUSALS.has(reason)
    ? (reason as WebhookUrlRefusal)
    : null
}

/** Test and Resend share a throttle of ten a minute per account. */
export const isThrottled = (error: unknown): boolean =>
  error instanceof TuyauError && error.status === 429
