// Values that look like a secret in a proposed change. Everything a source sends is shown to the
// owner and stored: a batch holding a key or a token is refused whole, and the problem names where
// it is, never the value.
import type { ModelChange, ModelChangeProblem } from './uml-model-change.ts'

/**
 * Not after a letter or a digit: a key starts a token, but may follow `_` or `-` (`API_KEY_ghp_…`,
 * a model key `stripe_sk_live_…`).
 */
const START = '(?<![A-Za-z0-9])'
/**
 * For `sk-` only, not after `_` or `-` either: a kebab-case name that holds `sk-`
 * (`risk-assessment`, `desk-booking`) is no key.
 */
const SK_START = '(?<![A-Za-z0-9_-])'

/** The shapes of the keys and tokens a batch must never carry. */
const SECRET_LIKE_PATTERNS: readonly RegExp[] = [
  // Coreloom UML API keys.
  new RegExp(`${START}clu_[A-Za-z0-9_-]{20,}`),
  // Anthropic and OpenAI keys (`sk-ant-`, `sk-proj-`, legacy `sk-`).
  new RegExp(`${SK_START}sk-[A-Za-z0-9_-]{20,}`),
  // Stripe secret and restricted keys.
  new RegExp(`${START}(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}`),
  // GitHub tokens: classic, OAuth, user-to-server, server-to-server, refresh, fine-grained.
  new RegExp(`${START}gh[pousr]_[A-Za-z0-9]{30,}`),
  new RegExp(`${START}github_pat_[A-Za-z0-9_]{30,}`),
  // GitLab personal access tokens.
  new RegExp(`${START}glpat-[A-Za-z0-9_-]{20,}`),
  // npm access tokens.
  new RegExp(`${START}npm_[A-Za-z0-9]{36,}`),
  // Webhook signing secrets (Stripe, Svix).
  new RegExp(`${START}whsec_[A-Za-z0-9+/=]{24,}`),
  // Hugging Face tokens.
  new RegExp(`${START}hf_[A-Za-z0-9]{30,}`),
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
  // Credentials in a URL: `scheme://user:password@host`.
  /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/,
]

const looksSecret = (text: string) => SECRET_LIKE_PATTERNS.some((pattern) => pattern.test(text))

/** How deep the scan of a raw input goes: a batch is four levels deep, a deeper input is refused by the schema. */
const SCAN_DEPTH = 8

/** A field name as a message may name it: a plain identifier, else a placeholder. */
const fieldName = (field: string) =>
  /^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(field) ? field : '<field>'

/**
 * The path of the first string under `value` that looks like a secret, field names included, or
 * `null`. The path is built from plain field names only (`fieldName`), so it never repeats a text
 * the input holds but an identifier.
 */
function secretPath(value: unknown, path: string, depth = 0): string | null {
  if (typeof value === 'string') return looksSecret(value) ? path : null
  if (depth >= SCAN_DEPTH || !value || typeof value !== 'object') return null
  if (Array.isArray(value)) {
    for (const [i, inner] of value.entries()) {
      const found = secretPath(inner, `${path}[${i}]`, depth + 1)
      if (found) return found
    }
    return null
  }
  for (const [field, inner] of Object.entries(value)) {
    const at = path ? `${path}.${fieldName(field)}` : fieldName(field)
    if (looksSecret(field)) return `${path || 'the batch'} (a field name)`
    const found = secretPath(inner, at, depth + 1)
    if (found) return found
  }
  return null
}

const refused = (where: string) =>
  `${where} holds a value that looks like a secret (a key or a token): the whole batch is refused. Remove it and send the batch again.`

/** The change a path is in (`changes[3].label` → 3). */
const indexOf = (path: string) => {
  const match = /^changes\[(\d+)\]/.exec(path)
  return match ? Number(match[1]) : undefined
}

/**
 * The first value of a batch as it was sent, before any schema reads it, that looks like a secret
 * (`SECRET_LIKE_PATTERNS`): every string under it and every field name, or `null`. The problem
 * names where it is (`changes[1].description`), never the value. `checkProposal` asks it first, so
 * no later message (a schema's, one that names a key or a relation label) can repeat a secret.
 */
function secretLikeInput(input: unknown): ModelChangeProblem | null {
  const where = secretPath(input, '')
  if (where === null) return null
  const index = indexOf(where)
  return {
    code: 'secret_like',
    ...(index !== undefined ? { index } : {}),
    message: refused(where || 'the batch'),
  }
}

/**
 * The first value of a parsed batch that looks like a secret (`SECRET_LIKE_PATTERNS`): in its
 * summary, then in every string of every change (keys, texts, rationale, evidence paths and code
 * keys, code patterns), or `null`. The problem names the field (`changes[1].description`), never
 * the value.
 */
function secretLikeProblem(
  changes: readonly ModelChange[],
  summary?: string,
): ModelChangeProblem | null {
  return secretLikeInput({ ...(summary !== undefined ? { summary } : {}), changes })
}

export { SECRET_LIKE_PATTERNS, secretLikeInput, secretLikeProblem }
