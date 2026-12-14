/**
 * Outside services the code talks to, named from the package it reaches them through: a call
 * on anything imported from one of these (`drive.use()`, `mail.sendLater()`, `new Sandbox()`)
 * is a `calls` edge to `external:<name>`. A package matches by its name or a subpath of it
 * (`@adonisjs/drive/services/main`). Only runtime imports count, never `import type`.
 */
export const KNOWN_SERVICES: readonly { package: string; external: string }[] = [
  { package: '@adonisjs/drive', external: 'drive' },
  { package: 'flydrive', external: 'drive' },
  { package: '@aws-sdk/client-s3', external: 's3' },
  { package: '@adonisjs/mail', external: 'mail' },
  { package: 'nodemailer', external: 'mail' },
  { package: '@adonisjs/redis', external: 'redis' },
  { package: 'ioredis', external: 'redis' },
  { package: 'redis', external: 'redis' },
  { package: 'e2b', external: 'e2b' },
  { package: 'stripe', external: 'stripe' },
  { package: 'openai', external: 'openai' },
  { package: '@anthropic-ai/sdk', external: 'anthropic' },
  { package: '@ai-sdk/openai', external: 'openai' },
  { package: '@ai-sdk/anthropic', external: 'anthropic' },
  { package: '@ai-sdk/mistral', external: 'mistral' },
  { package: '@ai-sdk/google', external: 'google-ai' },
  { package: '@mistralai/mistralai', external: 'mistral' },
  { package: '@octokit/rest', external: 'github' },
  { package: '@octokit/core', external: 'github' },
  { package: '@slack/web-api', external: 'slack' },
  { package: 'twilio', external: 'twilio' },
  { package: 'kafkajs', external: 'kafka' },
  { package: 'amqplib', external: 'rabbitmq' },
]

/** The service a package specifier reaches, or undefined. */
export function serviceOf(specifier: string): string | undefined {
  for (const service of KNOWN_SERVICES) {
    if (specifier === service.package || specifier.startsWith(`${service.package}/`)) {
      return service.external
    }
  }
  return undefined
}

/**
 * The host a literal URL names (`https://api.github.com/repos/...` → `api.github.com`), for an
 * outbound `fetch`; undefined for anything but an absolute http(s) URL with a plain host name.
 */
export function urlHost(text: string): string | undefined {
  const match = /^https?:\/\/([A-Za-z0-9.-]{1,253})(?::\d{1,5})?(?:[/?#]|$)/.exec(text)
  const host = match?.[1]?.toLowerCase()
  if (!host?.includes('.') || host.startsWith('.') || host.endsWith('.')) return undefined
  return host
}
