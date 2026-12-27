import limiter from '@adonisjs/limiter/services/main'
import { AGENT_TOOL_VALUE_READS_PER_MINUTE } from '#app/agent-configs/constants/agent-tools'
import { API_TOKEN_REQUESTS_PER_MINUTE } from '#app/api-tokens/constants/api-token'
import { TERMINAL_COMMANDS_PER_MINUTE } from '#app/assistant/constants/repository'
import { isCoreloomAuthEnabled } from '#app/auth/services/coreloom-auth'
import { CLI_LOGIN_REQUESTS_PER_MINUTE } from '#app/cli-logins/constants/cli-login'
import { CODE_SOURCE_VIEW_LIMITS } from '#app/code-maps/constants/code-map'
import { isCodePanelRequest } from '#app/code-maps/services/code-panel-request'
import { GITHUB_AGENT_TOKEN } from '#app/github/constants/github'
import { LLM_REQUESTS_PER_MINUTE } from '#app/llm/constants/llm'
import { REQUIREMENT_REVIEW_LIMITS } from '#app/requirement-verdicts/constants/requirement-reviews'
import { requirementVerdictsEnabled } from '#app/requirement-verdicts/services/requirement-verdicts-flag'
import {
  WEBHOOK_TESTS_PER_MINUTE,
  WEBHOOK_WRITES_PER_MINUTE,
} from '#app/webhooks/constants/webhooks'

/**
 * Per-IP throttle on the auth endpoints (register/login/logout/me), guarding
 * against brute-force and account-enumeration attempts.
 */
export const authThrottle = limiter.define('auth', () => {
  // No password to guess: what is left only says who is signed in, at each page.
  if (isCoreloomAuthEnabled()) return limiter.noLimit()
  return limiter.allowRequests(10).every('1 minute')
})

/**
 * Per-IP throttle on the sign-in with Coreloom Auth. Its own requests, which close sessions, carry
 * a signed token and are not limited: a lost one would leave someone signed in.
 */
export const coreloomAuthThrottle = limiter.define('coreloom_auth', ({ request }) => {
  if (request.url() === '/auth/backchannel-logout') return limiter.noLimit()
  return limiter.allowRequests(30).every('1 minute')
})

/**
 * Per-IP throttle on the CLI's browser login, which it starts and polls with no key: room for one
 * login polled every `CLI_LOGIN_POLL_SECONDS`, far too little to guess a device code.
 */
export const cliLoginThrottle = limiter.define('cli_login', () => {
  return limiter.allowRequests(CLI_LOGIN_REQUESTS_PER_MINUTE).every('1 minute')
})

/**
 * Per-token throttle on the routes an API token can reach. Runs after the
 * auth middleware; requests made with the session are not limited by it.
 */
export const apiTokenThrottle = limiter.define('api_token', ({ auth }) => {
  if (auth.authenticatedViaGuard !== 'api') return limiter.noLimit()
  const token = auth.use('api').getUserOrFail().currentAccessToken
  return limiter
    .allowRequests(API_TOKEN_REQUESTS_PER_MINUTE)
    .every('1 minute')
    .usingKey(`token_${token.identifier}`)
})

/**
 * Per-token throttle on the CLI's reads of the agent tools' values, apart from the token's other
 * requests: one read per MCP server start.
 */
export const agentToolValuesThrottle = limiter.define('agent_tool_values', ({ auth }) => {
  const token = auth.use('api').getUserOrFail().currentAccessToken
  return limiter
    .allowRequests(AGENT_TOOL_VALUE_READS_PER_MINUTE)
    .every('1 minute')
    .usingKey(`tool_values_${token.identifier}`)
})

/**
 * Per-account throttle on the GitHub tokens given to agents, whatever the key: each one costs the
 * GitHub App several API calls.
 */
export const githubAgentTokenThrottle = limiter.define('github_agent_token', ({ auth }) => {
  return limiter
    .allowRequests(GITHUB_AGENT_TOKEN.requestsPerMinute)
    .every('1 minute')
    .usingKey(`github_agent_token_${auth.use('api').getUserOrFail().id}`)
})

/**
 * Per-user throttle on the calls made with the user's own LLM provider (connection test and
 * rule proposals, one budget for both). Those routes accept the session only.
 */
export const llmThrottle = limiter.define('llm', ({ auth }) => {
  return limiter
    .allowRequests(LLM_REQUESTS_PER_MINUTE)
    .every('1 minute')
    .usingKey(`user_${auth.getUserOrFail().id}`)
})

/** Per-user throttle on the commands of the owner's terminal in a repository sandbox. */
export const terminalThrottle = limiter.define('terminal', ({ auth }) => {
  return limiter
    .allowRequests(TERMINAL_COMMANDS_PER_MINUTE)
    .every('1 minute')
    .usingKey(`terminal_${auth.getUserOrFail().id}`)
})

/**
 * Per-user throttle on the webhook calls the owner asks for (Test and Resend, one budget for
 * both): each makes the server call a URL the owner typed.
 */
export const webhookTestsThrottle = limiter.define('webhook_tests', ({ auth }) => {
  return limiter
    .allowRequests(WEBHOOK_TESTS_PER_MINUTE)
    .every('1 minute')
    .usingKey(`webhook_tests_${auth.getUserOrFail().id}`)
})

/**
 * Per-user throttle on the webhook writes (creation, change, secret regeneration, one budget for
 * the three): a creation or a change resolves a host name the owner typed.
 */
export const webhookWritesThrottle = limiter.define('webhook_writes', ({ auth }) => {
  return limiter
    .allowRequests(WEBHOOK_WRITES_PER_MINUTE)
    .every('1 minute')
    .usingKey(`webhook_writes_${auth.getUserOrFail().id}`)
})

/**
 * Per-user throttles on the code panel's reads (`GET /code-maps/:id/source`), a minute's and an
 * hour's: each read starts a sandbox and fetches a commit, and a private repository's costs the
 * GitHub App three API calls. Only a request the controller would answer counts
 * (`isCodePanelRequest`): a token or a cross-site request reads 404 without spending the
 * owner's budget.
 */
export const codeSourceViewThrottle = limiter.define('code_source_view', (ctx) => {
  if (!isCodePanelRequest(ctx)) return limiter.noLimit()
  return limiter
    .allowRequests(CODE_SOURCE_VIEW_LIMITS.perMinute)
    .every('1 minute')
    .usingKey(`code_source_view_${ctx.auth.getUserOrFail().id}`)
})

/** The key of a user's hourly code panel budget (the limiter prefixes it with its name). */
export function codeSourceViewHourKey(userId: number): string {
  return `code_source_view_hourly_${userId}`
}

export const codeSourceViewHourlyThrottle = limiter.define('code_source_view_hourly', (ctx) => {
  if (!isCodePanelRequest(ctx)) return limiter.noLimit()
  return limiter
    .allowRequests(CODE_SOURCE_VIEW_LIMITS.perHour)
    .every('1 hour')
    .usingKey(codeSourceViewHourKey(ctx.auth.getUserOrFail().id))
})

/**
 * Per-account throttles on starting a run that opens a requirement review session (verdicts,
 * rules found in the code), a minute's and an hour's: its job makes a GitHub installation token
 * for a private repository, starts a sandbox and clones a commit. One opening at a time per
 * account besides (`acquireOpening`). Only a request the controller would answer counts: while
 * the feature is off for the account it reads 404 without spending anything.
 */
function requirementReviewOpenLimit(name: string, requests: number, every: '1 minute' | '1 hour') {
  return limiter.define(name, async (ctx) => {
    const user = ctx.auth.getUserOrFail()
    // `define` types an async builder as `Promise<HttpLimiter> | Promise<null>`, never both.
    if (!(await requirementVerdictsEnabled(user))) return limiter.noLimit() as never
    return limiter.allowRequests(requests).every(every).usingKey(`${name}_${user.id}`)
  })
}

export const requirementReviewOpenThrottle = requirementReviewOpenLimit(
  'requirement_review_open',
  REQUIREMENT_REVIEW_LIMITS.opensPerMinute,
  '1 minute',
)

export const requirementReviewOpenHourlyThrottle = requirementReviewOpenLimit(
  'requirement_review_open_hourly',
  REQUIREMENT_REVIEW_LIMITS.opensPerHour,
  '1 hour',
)
