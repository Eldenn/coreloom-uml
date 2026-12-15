import { randomBytes } from 'node:crypto'
import encryption from '@adonisjs/core/services/encryption'
import {
  WEBHOOK_SECRET_BYTES,
  WEBHOOK_SECRET_PREFIX,
  WEBHOOK_SECRET_PURPOSE,
} from '#app/webhooks/constants/webhooks'
import type WebhookEndpoint from '#app/webhooks/models/webhook-endpoint'
import { webhookSecretsKeysList } from '#config/encryption'
import env from '#start/env'

/*
 * This module is the only code that makes, seals or opens a webhook's secret. A secret is
 * answered to the owner twice only (the creation and the regeneration of its endpoint), and
 * opened in `DeliverWebhookJob.process()` to sign; it is never logged, traced, put in an error,
 * a job's data, Redis or any other answer, and no hint of it is kept.
 */

/**
 * Why no secret can be sealed or opened here, or `null`: production has no fallback key, so it
 * needs `WEBHOOK_SECRETS_ENCRYPTION_KEYS`. Pure, so it is tested without a production process.
 */
export function webhookSecretsProblem(nodeEnv: string, keys: readonly string[]): string | null {
  return nodeEnv === 'production' && keys.length === 0
    ? 'WEBHOOK_SECRETS_ENCRYPTION_KEYS is required in production to seal or open a webhook secret'
    : null
}

/** Whether this instance can seal and open secrets; the routes answer 503 otherwise. */
export function webhookSecretsAvailable(): boolean {
  return webhookSecretsProblem(env.get('NODE_ENV'), webhookSecretsKeysList) === null
}

function webhookSecrets() {
  const problem = webhookSecretsProblem(env.get('NODE_ENV'), webhookSecretsKeysList)
  if (problem) throw new Error(problem)
  return encryption.use('webhookSecrets')
}

/**
 * What a secret is bound to: its owner and its endpoint. A ciphertext copied to another endpoint
 * or account never decrypts there.
 */
export function secretPurpose(endpoint: Pick<WebhookEndpoint, 'id' | 'userId'>): string {
  return `${WEBHOOK_SECRET_PURPOSE}:${endpoint.userId}:${endpoint.id}`
}

/** A new secret: `whsec_` and 32 random bytes in base64url. */
export function generateWebhookSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${randomBytes(WEBHOOK_SECRET_BYTES).toString('base64url')}`
}

/**
 * Gives a saved endpoint a new secret, sealed for it, and answers the secret for the one answer
 * that may show it. The caller saves the endpoint.
 */
export function assignNewSecret(endpoint: WebhookEndpoint): string {
  const secret = generateWebhookSecret()
  endpoint.sealedSecret = webhookSecrets().encrypt(secret, { purpose: secretPurpose(endpoint) })
  return secret
}

/** The endpoint's secret, or null when it does not open (another key, a ciphertext moved). */
export function openWebhookSecret(endpoint: WebhookEndpoint): string | null {
  if (endpoint.sealedSecret === '') return null
  const secret = webhookSecrets().decrypt<string>(endpoint.sealedSecret, secretPurpose(endpoint))
  return typeof secret === 'string' && secret.startsWith(WEBHOOK_SECRET_PREFIX) ? secret : null
}
