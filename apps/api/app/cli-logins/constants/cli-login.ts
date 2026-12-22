/**
 * The CLI's browser login (RFC 8628's device flow): the CLI asks for a login, the owner approves it
 * on the web page `CLI_LOGIN_PAGE` after checking that its code is the one the terminal shows, and
 * the CLI, which polls meanwhile, then gets a new API token.
 */
export const CLI_LOGIN_PAGE = '/cli/login'

/** How long a login waits for the owner, in Redis, before it is gone. */
export const CLI_LOGIN_TTL_SECONDS = 600
/** How often the CLI asks whether the owner approved. */
export const CLI_LOGIN_POLL_SECONDS = 3
/** Lifetime of the token a login creates: `login` again once it ends. */
export const CLI_LOGIN_TOKEN_DAYS = 90
/** Longest name the CLI gives its machine, shown on the page and in the token's name. */
export const CLI_LOGIN_CLIENT_MAX_LENGTH = 60

/** The identity commits carry, asked for a GitHub login: as long as an account's own. */
export const GIT_NAME_MAX_LENGTH = 255
export const GIT_EMAIL_MAX_LENGTH = 254
/** One line without control characters: both end in a Git configuration file. */
export const GIT_IDENTITY_PATTERN = /^[^\p{Cc}\p{Zl}\p{Zp}]*$/u

/** The largest `projects.id` (a Postgres integer): past it, the query would fail. */
export const PROJECT_ID_MAX = 2_147_483_647

/** The code the owner compares: no letters that look alike (0/O, 1/I/L), two groups of four. */
export const USER_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'
export const USER_CODE_LENGTH = 8
export const USER_CODE_PATTERN = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/

/** Requests per minute and address on the routes the CLI calls without a key. */
export const CLI_LOGIN_REQUESTS_PER_MINUTE = 40

export const CliLoginStatus = {
  Pending: 'pending',
  Approved: 'approved',
  Denied: 'denied',
  Expired: 'expired',
} as const
export type CliLoginStatus = (typeof CliLoginStatus)[keyof typeof CliLoginStatus]
