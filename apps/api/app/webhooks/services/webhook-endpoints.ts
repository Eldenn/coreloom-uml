import type { HttpContext } from '@adonisjs/core/http'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { DateTime } from 'luxon'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import Project from '#app/projects/models/project'
import { findOwnedProject } from '#app/projects/services/owned-project'
import type User from '#app/users/models/user'
import {
  WEBHOOK_ADDRESS_REFUSED_MESSAGE,
  WEBHOOK_DELIVERY,
  WEBHOOK_LIMITS,
  WEBHOOK_NOT_FOUND,
  WEBHOOK_SECRETS_UNAVAILABLE,
  WebhookFailure,
  type WebhookSubscribableEvent,
  WebhookUrlRefusalReason,
} from '#app/webhooks/constants/webhooks'
import WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
import { checkWebhookUrl, webhooksRequireHttps } from '#app/webhooks/services/webhook-address'
import WebhookResolver from '#app/webhooks/services/webhook-resolver'
import { assignNewSecret, webhookSecretsAvailable } from '#app/webhooks/services/webhook-secrets'

/** Every webhook route answers 404 while this is false for the user. */
export function architectureAgentsEnabled(user: User): Promise<boolean> {
  return isFeatureEnabled(FeatureFlagKey.ArchitectureAgents, user)
}

/** Why a webhook route cannot go on, or the project (and the endpoint) it is about. */
export type WebhookScope =
  | { refused: 'not_found' | 'unavailable' }
  | { project: Project; endpoint: WebhookEndpoint | null }

/**
 * The checks every webhook route starts with: the flag (404 while off), the encrypter (503 in
 * production without its keys), the project the caller owns (404 otherwise) and, when asked,
 * an endpoint of that project (404 otherwise).
 */
export async function webhookScope(
  user: User,
  projectId: number,
  webhookId?: number,
): Promise<WebhookScope> {
  if (!(await architectureAgentsEnabled(user))) return { refused: 'not_found' }
  if (!webhookSecretsAvailable()) return { refused: 'unavailable' }
  const project = await findOwnedProject(projectId, user)
  if (!project) return { refused: 'not_found' }
  if (webhookId === undefined) return { project, endpoint: null }
  const endpoint = await WebhookEndpoint.query()
    .where('id', webhookId)
    .where('projectId', project.id)
    .first()
  return endpoint ? { project, endpoint } : { refused: 'not_found' }
}

/**
 * Answers a route whose `webhookScope` refused, or found no endpoint: 503 while the encrypter is
 * unavailable, 404 otherwise, through the typed response helpers.
 */
export function answerScopeRefusal(response: HttpContext['response'], scope: WebhookScope) {
  return 'refused' in scope && scope.refused === 'unavailable'
    ? response.serviceUnavailable(WEBHOOK_SECRETS_UNAVAILABLE)
    : response.notFound(WEBHOOK_NOT_FOUND)
}

/** The body of a 422 for a URL a webhook may not call. */
export type WebhookUrlRefusalBody = {
  error: { message: string; field: 'url'; reason: WebhookUrlRefusalReason }
}

/**
 * Why this URL may not be registered, or null. Its form is told precisely; anything about its
 * host name (it does not resolve, not in time, or to a private or reserved address) is told with
 * one reason and one message, so no one learns from it which internal names exist. The
 * resolution is bounded by `WEBHOOK_DELIVERY.resolveTimeoutMs`.
 */
export async function registrationProblem(url: string): Promise<WebhookUrlRefusalBody | null> {
  const resolver = await app.container.make(WebhookResolver)
  const checked = await checkWebhookUrl(url, {
    requireHttps: webhooksRequireHttps(),
    resolve: (host) => resolver.resolve(host),
    resolveTimeoutMs: WEBHOOK_DELIVERY.resolveTimeoutMs,
  })
  if (checked.ok) return null
  return checked.failure === WebhookFailure.InvalidUrl
    ? {
        error: {
          message: checked.message,
          field: 'url',
          reason: WebhookUrlRefusalReason.InvalidUrl,
        },
      }
    : {
        error: {
          message: WEBHOOK_ADDRESS_REFUSED_MESSAGE,
          field: 'url',
          reason: WebhookUrlRefusalReason.AddressRefused,
        },
      }
}

export type WebhookFields = { url: string; events: WebhookSubscribableEvent[] }

/**
 * Adds an endpoint with a new secret to the project, under a lock on the project so two at once
 * never pass `WEBHOOK_LIMITS.perProject`: `full` past it, else the endpoint and its secret, which
 * the caller answers once. The URL is checked by the caller (`registrationProblem`).
 */
export async function createWebhook(
  project: Project,
  fields: WebhookFields,
): Promise<'full' | { endpoint: WebhookEndpoint; secret: string }> {
  return db.transaction(async (trx) => {
    await Project.query({ client: trx }).where('id', project.id).forUpdate().firstOrFail()
    const held = await WebhookEndpoint.query({ client: trx })
      .where('projectId', project.id)
      .count('* as total')
    if (Number(held[0].$extras.total) >= WEBHOOK_LIMITS.perProject) return 'full'

    const endpoint = new WebhookEndpoint().fill({
      projectId: project.id,
      userId: project.userId,
      url: fields.url,
      events: fields.events,
      // Sealed once the row has its id, which the secret is bound to, in this transaction.
      sealedSecret: '',
      active: true,
      consecutiveFailures: 0,
      disabledAt: null,
    })
    endpoint.useTransaction(trx)
    await endpoint.save()
    const secret = assignNewSecret(endpoint)
    await endpoint.save()
    return { endpoint, secret }
  })
}

/**
 * Changes an endpoint; omitted fields are left as they are. Enabling it again sets its failure
 * counter back to 0; disabling it records when.
 */
export async function updateWebhook(
  endpoint: WebhookEndpoint,
  fields: Partial<WebhookFields> & { active?: boolean },
): Promise<WebhookEndpoint> {
  if (fields.url !== undefined) endpoint.url = fields.url
  if (fields.events !== undefined) endpoint.events = fields.events
  if (fields.active === true && !endpoint.active) {
    endpoint.merge({ active: true, consecutiveFailures: 0, disabledAt: null })
  } else if (fields.active === false && endpoint.active) {
    endpoint.merge({ active: false, disabledAt: DateTime.now() })
  }
  await endpoint.save()
  return endpoint
}

/** Replaces the endpoint's secret; answers the new one, for the one answer that shows it. */
export async function regenerateSecret(endpoint: WebhookEndpoint): Promise<string> {
  const secret = assignNewSecret(endpoint)
  await endpoint.save()
  return secret
}
