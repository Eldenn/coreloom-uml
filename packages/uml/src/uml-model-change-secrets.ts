// Values that look like a secret in a proposed change. Everything a source sends is shown to the
// owner and stored: a batch holding a key or a token is refused whole, and the problem names where
// it is, never the value.
import type { ModelChange, ModelChangeProblem } from './uml-model-change.ts'

/**
 * Not after a letter, a digit, `_` or `-`: a key starts a token, so a kebab-case name that holds
 * `sk-` (`risk-assessment`, `desk-booking`) is no key.
 */
const START = '(?<![A-Za-z0-9_-])'

/** The shapes of the keys and tokens a batch must never carry. */
const SECRET_LIKE_PATTERNS: readonly RegExp[] = [
  // Coreloom UML API keys.
  new RegExp(`${START}clu_[A-Za-z0-9_-]{20,}`),
  // Anthropic and OpenAI keys (`sk-ant-`, `sk-proj-`, legacy `sk-`).
  new RegExp(`${START}sk-[A-Za-z0-9_-]{20,}`),
  // Stripe secret and restricted keys.
  new RegExp(`${START}(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}`),
  // GitHub tokens: classic, OAuth, user-to-server, server-to-server, refresh, fine-grained.
  new RegExp(`${START}gh[pousr]_[A-Za-z0-9]{30,}`),
  new RegExp(`${START}github_pat_[A-Za-z0-9_]{30,}`),
  // AWS access key ids.
  new RegExp(`${START}(?:AKIA|ASIA)[0-9A-Z]{16}`),
  // PEM private keys.
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  // Slack tokens.
  new RegExp(`${START}xox[abposr]-[A-Za-z0-9-]{10,}`),
  // Google API keys.
  new RegExp(`${START}AIza[0-9A-Za-z_-]{35}`),
  // JWTs (OAuth access tokens).
  new RegExp(`${START}eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}`),
]

const looksSecret = (text: string) => SECRET_LIKE_PATTERNS.some((pattern) => pattern.test(text))

/** The path of the first string under `value` that looks like a secret, or `null`. */
function secretPath(value: unknown, path: string): string | null {
  if (typeof value === 'string') return looksSecret(value) ? path : null
  if (Array.isArray(value)) {
    for (const [i, inner] of value.entries()) {
      const found = secretPath(inner, `${path}[${i}]`)
      if (found) return found
    }
    return null
  }
  if (value && typeof value === 'object') {
    for (const [field, inner] of Object.entries(value)) {
      const found = secretPath(inner, `${path}.${field}`)
      if (found) return found
    }
  }
  return null
}

const refused = (where: string) =>
  `${where} holds a value that looks like a secret (a key or a token): the whole batch is refused. Remove it and send the batch again.`

/**
 * The first value of the batch that looks like a secret (`SECRET_LIKE_PATTERNS`): in its summary,
 * then in every string of every change (keys, texts, rationale, evidence paths and code keys, code
 * patterns), or `null`. The problem names the field (`changes[1].description`), never the value.
 */
function secretLikeProblem(
  changes: readonly ModelChange[],
  summary?: string,
): ModelChangeProblem | null {
  if (summary !== undefined && looksSecret(summary))
    return { code: 'secret_like', message: refused('summary') }
  for (const [index, change] of changes.entries()) {
    const where = secretPath(change, `changes[${index}]`)
    if (where) return { code: 'secret_like', index, message: refused(where) }
  }
  return null
}

export { SECRET_LIKE_PATTERNS, secretLikeProblem }
