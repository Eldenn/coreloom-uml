// Values that look like a secret in a proposed change. Everything a source sends is shown to the
// owner and stored: a batch holding a key or a token is refused whole, and the problem names where
// it is, never the value.
//
// The scan runs on a batch as a stranger sent it, before any schema bounds it: every pattern starts
// on a literal and bounds its quantifiers (no pattern rescans a long run of characters from each
// position), and no string longer than `SECRET_SCAN_LENGTH` is read at all.
import { MODEL_LIMITS } from './uml-model.ts'
import {
  MODEL_CHANGE_LIMITS,
  type ModelChange,
  type ModelChangeProblem,
} from './uml-model-change.ts'

/**
 * The longest string a change can hold (a description): a longer one, value or field name, is not
 * scanned, since the schema refuses it and its message repeats no value.
 */
const SECRET_SCAN_LENGTH = Math.max(
  MODEL_LIMITS.keyLength,
  MODEL_LIMITS.labelLength,
  MODEL_LIMITS.descriptionLength,
  MODEL_LIMITS.technologyLength,
  MODEL_LIMITS.relationLabelLength,
  MODEL_CHANGE_LIMITS.summary,
  MODEL_CHANGE_LIMITS.rationale,
  MODEL_CHANGE_LIMITS.evidencePath,
  MODEL_CHANGE_LIMITS.codeKey,
)

/**
 * Not after a letter or a digit: a key starts a token, but may follow `_` or `-` (`API_KEY_ghp_…`,
 * a model key `stripe_sk_live_…`).
 */
const START = '(?<![A-Za-z0-9])'
/**
 * Not after a letter, a digit, `_` or `-` either. For `sk-`: a kebab-case name that holds `sk-`
 * (`risk-assessment`, `desk-booking`) is no key. For a JWT: a run of its characters has one start,
 * so a run of `eyJ-eyJ-…` is not read again from each `eyJ`.
 */
const WORD_START = '(?<![A-Za-z0-9_-])'
/** The longest token matched: a longer one still matches on its first characters. */
const TOKEN = 256
/** The longest part of a JWT. */
const JWT_PART = SECRET_SCAN_LENGTH

/** The shapes of the keys and tokens a batch must never carry. */
const SECRET_LIKE_PATTERNS: readonly RegExp[] = [
  // Coreloom UML API keys.
  new RegExp(`${START}clu_[A-Za-z0-9_-]{20,${TOKEN}}`),
  // Anthropic and OpenAI keys (`sk-ant-`, `sk-proj-`, legacy `sk-`).
  new RegExp(`${WORD_START}sk-[A-Za-z0-9_-]{20,${TOKEN}}`),
  // Stripe secret and restricted keys.
  new RegExp(`${START}(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,${TOKEN}}`),
  // GitHub tokens: classic, OAuth, user-to-server, server-to-server, refresh, fine-grained.
  new RegExp(`${START}gh[pousr]_[A-Za-z0-9]{30,${TOKEN}}`),
  new RegExp(`${START}github_pat_[A-Za-z0-9_]{30,${TOKEN}}`),
  // GitLab personal access tokens.
  new RegExp(`${START}glpat-[A-Za-z0-9_-]{20,${TOKEN}}`),
  // npm access tokens.
  new RegExp(`${START}npm_[A-Za-z0-9]{36,${TOKEN}}`),
  // Webhook signing secrets (Stripe, Svix).
  new RegExp(`${START}whsec_[A-Za-z0-9+/=]{24,${TOKEN}}`),
  // Hugging Face tokens.
  new RegExp(`${START}hf_[A-Za-z0-9]{30,${TOKEN}}`),
  // AWS access key ids.
  new RegExp(`${START}(?:AKIA|ASIA)[0-9A-Z]{16}`),
  // PEM private keys.
  /-----BEGIN [A-Z0-9 ]{0,64}PRIVATE KEY-----/,
  // Slack tokens.
  new RegExp(`${START}xox[abposr]-[A-Za-z0-9-]{10,${TOKEN}}`),
  // Google API keys.
  new RegExp(`${START}AIza[0-9A-Za-z_-]{35}`),
  // JWTs (OAuth access tokens).
  new RegExp(
    `${WORD_START}eyJ[A-Za-z0-9_-]{10,${JWT_PART}}\\.eyJ[A-Za-z0-9_-]{10,${JWT_PART}}\\.[A-Za-z0-9_-]{10,${JWT_PART}}`,
  ),
  // Credentials in a URL: `scheme://user:password@host`, read from the `://`.
  /:\/\/[^\s/:@]{1,256}:[^\s/@]{1,256}@/,
]

const looksSecret = (text: string) =>
  text.length <= SECRET_SCAN_LENGTH && SECRET_LIKE_PATTERNS.some((pattern) => pattern.test(text))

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

export { fieldName, SECRET_LIKE_PATTERNS, SECRET_SCAN_LENGTH, secretLikeInput, secretLikeProblem }
