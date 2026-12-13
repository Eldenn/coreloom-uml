import { lookup } from 'node:dns/promises'
import type { ResolvedAddress } from '#app/webhooks/services/webhook-address'

/**
 * Resolves a webhook's host name to all its addresses, once per check. Resolved from the
 * container: the specs swap it (`FakeWebhookResolver`) and never reach a DNS server.
 */
export default class WebhookResolver {
  async resolve(host: string): Promise<ResolvedAddress[]> {
    return lookup(host, { all: true, verbatim: true })
  }
}
