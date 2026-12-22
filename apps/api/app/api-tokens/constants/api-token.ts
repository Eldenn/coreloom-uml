/**
 * What an API token may do on the architectures API. A request that only
 * reads (GET/HEAD) needs `read`; any other method needs `write`. `secrets`
 * reads the values of the agent tools' variables and nothing else: it is the
 * CLI's key for `coreloom-uml mcp run`, never given with another ability
 * (`SECRETS_ALONE`), so the key an agent may see cannot read them. `github`
 * only gets GitHub tokens for the project and repository its
 * `github_agent_keys` row names: made by `coreloom-uml login --github`, alone.
 */
export const ApiTokenAbility = {
  Read: 'read',
  Write: 'write',
  Secrets: 'secrets',
  Github: 'github',
} as const
export type ApiTokenAbility = (typeof ApiTokenAbility)[keyof typeof ApiTokenAbility]
/** Those the settings form gives: a `github` key needs a repository, picked at its sign-in. */
export const API_TOKEN_FORM_ABILITIES = [
  ApiTokenAbility.Read,
  ApiTokenAbility.Write,
  ApiTokenAbility.Secrets,
] as const

/** Answered (422) to a token asked with `secrets` and another ability. */
export const SECRETS_ALONE = {
  error: { message: 'The "secrets" ability is given alone: create a separate token for it.' },
} as const

/** Shown in clear at the start of every token, so secret scanners can spot it. */
export const API_TOKEN_PREFIX = 'clu_'
/** Bucket of `auth_access_tokens` rows these tokens live in. */
export const API_TOKEN_TYPE = 'api_token'
/** Characters of the token kept in clear (`hint`) to tell tokens apart. */
export const API_TOKEN_HINT_LENGTH = 4

export const API_TOKEN_NAME_MAX_LENGTH = 100
/** Longest lifetime a token can be given; `null` means it never expires. */
export const API_TOKEN_MAX_EXPIRY_DAYS = 365
/** Tokens one account can hold at once (expired ones included until revoked). */
export const API_TOKENS_PER_USER_MAX = 20

/** Requests one token can make per minute on the architectures API. */
export const API_TOKEN_REQUESTS_PER_MINUTE = 120
