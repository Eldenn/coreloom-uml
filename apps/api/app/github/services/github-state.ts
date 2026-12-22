import encryption from '@adonisjs/core/services/encryption'
import { TokenPurpose } from '#app/auth/constants/token-purpose'
import {
  GITHUB_AGENT_STATE_PREFIX,
  GITHUB_DEFAULT_RETURN_TO,
  GITHUB_LIMITS,
} from '#app/github/constants/github'
import type User from '#app/users/models/user'

/**
 * The `state` of a GitHub App connection: encrypted with APP_KEY, bound to the user who started
 * it, valid ten minutes. GitHub sends it back with the `code`; a `code` arriving with another
 * user's state, or none, is refused, so nobody can link their own GitHub account (or anyone
 * else's installation) to someone else's session.
 *
 * The code maps' connection and the agents' one each have their own purpose: a state made for one
 * never decrypts for the other.
 */

type StatePayload = { u: number; r: string }
type StatePurpose = typeof TokenPurpose.GithubConnection | typeof TokenPurpose.GithubAgentConnection

export function createGithubState(user: User, returnTo: string | undefined): string {
  return sealState(user, returnTo, TokenPurpose.GithubConnection)
}

/** Where to go back to, or null when the state is not this user's, expired or forged. */
export function readGithubState(state: string, user: User): string | null {
  return openState(state, user, TokenPurpose.GithubConnection)
}

/** The same for the connection that lets the user's agents act on GitHub. */
export function createGithubAgentState(user: User, returnTo: string | undefined): string {
  return `${GITHUB_AGENT_STATE_PREFIX}${sealState(user, returnTo, TokenPurpose.GithubAgentConnection)}`
}

export function readGithubAgentState(state: string, user: User): string | null {
  if (!state.startsWith(GITHUB_AGENT_STATE_PREFIX)) return null
  const sealed = state.slice(GITHUB_AGENT_STATE_PREFIX.length)
  return openState(sealed, user, TokenPurpose.GithubAgentConnection)
}

function sealState(user: User, returnTo: string | undefined, purpose: StatePurpose): string {
  return encryption.encrypt({ u: user.id, r: safeReturnTo(returnTo) } satisfies StatePayload, {
    expiresIn: GITHUB_LIMITS.stateTtl,
    purpose,
  })
}

function openState(state: string, user: User, purpose: StatePurpose): string | null {
  const payload = encryption.decrypt<StatePayload>(state, purpose)
  if (!payload || payload.u !== user.id) return null
  return safeReturnTo(payload.r)
}

/** A path of the web app (`/projects/3?tab=code`), never another origin. */
export function safeReturnTo(value: string | undefined): string {
  if (
    !value ||
    value.length > GITHUB_LIMITS.returnTo ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    [...value].some((char) => char.charCodeAt(0) < 0x20)
  ) {
    return GITHUB_DEFAULT_RETURN_TO
  }
  return value
}
