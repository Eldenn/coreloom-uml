import { Resolver } from 'node:dns/promises'
import { WEBHOOK_DELIVERY } from '#app/webhooks/constants/webhooks'
import type { ResolvedAddress } from '#app/webhooks/services/webhook-address'

/** What the resolver needs of `dns.promises.Resolver`: the specs give a stand-in. */
export type AddressQueries = Pick<Resolver, 'resolve4' | 'resolve6'>

/** A c-ares resolver that gives up a query after `WEBHOOK_DELIVERY.resolveTimeoutMs`, once. */
const boundedResolver = (): AddressQueries =>
  new Resolver({ timeout: WEBHOOK_DELIVERY.resolveTimeoutMs, tries: 1 })

/**
 * Resolves a webhook's host name to all its addresses (A then AAAA), once per check, with
 * `dns.promises.Resolver` (c-ares) rather than `dns.lookup`: c-ares runs off the libuv threadpool
 * and honours a timeout, where `getaddrinfo` holds one of the pool's four threads, with no time
 * limit, while an authoritative server does not answer (freezing the process's file system,
 * crypto and password hashing). c-ares asks DNS servers only and never reads `/etc/hosts`: the
 * names of this machine are refused by name first (`isDeniedHostName`), and since the call is
 * pinned to the address checked here, `/etc/hosts` never decides where it goes. Resolved from the
 * container: the specs swap it (`FakeWebhookResolver`) and never reach a DNS server.
 */
export default class WebhookResolver {
  constructor(private readonly queries: () => AddressQueries = boundedResolver) {}

  async resolve(host: string): Promise<ResolvedAddress[]> {
    const queries = this.queries()
    const [ipv4, ipv6] = await Promise.allSettled([queries.resolve4(host), queries.resolve6(host)])
    const addresses: ResolvedAddress[] = [
      ...(ipv4.status === 'fulfilled' ? ipv4.value.map((address) => ({ address, family: 4 })) : []),
      ...(ipv6.status === 'fulfilled' ? ipv6.value.map((address) => ({ address, family: 6 })) : []),
    ]
    if (addresses.length === 0) {
      throw ipv4.status === 'rejected' ? ipv4.reason : new Error('The host name has no address')
    }
    return addresses
  }
}
