import { createHash, randomBytes, randomInt } from 'node:crypto'
import redis from '@adonisjs/redis/services/main'
import { ApiTokenAbility } from '#app/api-tokens/constants/api-token'
import { mintApiToken } from '#app/api-tokens/services/mint-api-token'
import {
  CLI_LOGIN_TOKEN_DAYS,
  CLI_LOGIN_TTL_SECONDS,
  CliLoginStatus,
  USER_CODE_ALPHABET,
  USER_CODE_LENGTH,
} from '#app/cli-logins/constants/cli-login'
import { type GithubAgentGrant, mintGithubAgentKey } from '#app/github/services/github-agent-keys'
import User from '#app/users/models/user'

/** The name and email the machine's commits carry. */
export type GitIdentity = { name: string; email: string }

/**
 * What an approved login gives: a key to the account (never `secrets`, which is given alone and
 * by hand), or one that only gets GitHub tokens for one project and repository.
 */
export type CliLoginGrant =
  | { kind: 'account'; abilities: [typeof ApiTokenAbility.Read] | ['read', 'write'] }
  | ({ kind: 'github'; git: GitIdentity } & GithubAgentGrant)

/**
 * A login waiting in Redis under its user code. It holds the hash of the device code, never the
 * code itself, and never a token: the token is created when the CLI collects it. The email of a
 * GitHub login is personal data: it is nowhere else, and goes with the login.
 */
type StoredLogin = {
  device: string
  client: string
  expiresAt: string
  /** Set for a GitHub login, by a machine nobody signed in: its owner is checked on approval. */
  projectId?: number
} & (
  | { status: typeof CliLoginStatus.Pending | typeof CliLoginStatus.Denied }
  | { status: typeof CliLoginStatus.Approved; userId: number; grant?: CliLoginGrant }
)

export type CliLogin = Pick<StoredLogin, 'client' | 'status' | 'expiresAt'> & {
  userCode: string
  /** The project a GitHub login names, null for any other login. */
  projectId: number | null
}

const codeKey = (userCode: string) => `cli-login:code:${userCode}`
const deviceKey = (hash: string) => `cli-login:device:${hash}`
const hashOf = (deviceCode: string) => createHash('sha256').update(deviceCode).digest('hex')

function newUserCode(): string {
  const chars = Array.from(
    { length: USER_CODE_LENGTH },
    () => USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)],
  ).join('')
  return `${chars.slice(0, 4)}-${chars.slice(4)}`
}

async function read(userCode: string): Promise<StoredLogin | null> {
  const raw = await redis.get(codeKey(userCode))
  return raw ? (JSON.parse(raw) as StoredLogin) : null
}

/** A new login: the device code goes to the CLI alone, the user code to the page too. */
export async function startCliLogin(client: string, github?: { projectId: number }) {
  const deviceCode = randomBytes(32).toString('base64url')
  const device = hashOf(deviceCode)
  const expiresAt = new Date(Date.now() + CLI_LOGIN_TTL_SECONDS * 1000).toISOString()
  const login: StoredLogin = {
    device,
    client,
    status: CliLoginStatus.Pending,
    expiresAt,
    projectId: github?.projectId,
  }
  // Two logins drawing the same code at once: the second draws again.
  for (;;) {
    const userCode = newUserCode()
    const stored = await redis.set(
      codeKey(userCode),
      JSON.stringify(login),
      'EX',
      CLI_LOGIN_TTL_SECONDS,
      'NX',
    )
    if (stored !== 'OK') continue
    await redis.set(deviceKey(device), userCode, 'EX', CLI_LOGIN_TTL_SECONDS)
    return { deviceCode, userCode, expiresAt }
  }
}

/** What the page shows of a login; null once it is gone. */
export async function findCliLogin(userCode: string): Promise<CliLogin | null> {
  const login = await read(userCode)
  return (
    login && {
      userCode,
      client: login.client,
      status: login.status,
      expiresAt: login.expiresAt,
      projectId: login.projectId ?? null,
    }
  )
}

/**
 * The owner's answer, for a login still waiting (false otherwise). Approving records who approved
 * and what for; the token itself is created when the CLI collects it.
 */
export async function answerCliLogin(
  userCode: string,
  answer: { approved: true; user: User; grant: CliLoginGrant } | { approved: false },
): Promise<boolean> {
  const login = await read(userCode)
  if (!login || login.status !== CliLoginStatus.Pending) return false
  const next: StoredLogin = answer.approved
    ? {
        ...login,
        status: CliLoginStatus.Approved,
        userId: answer.user.id,
        grant: answer.grant,
      }
    : { ...login, status: CliLoginStatus.Denied }
  return (await redis.set(codeKey(userCode), JSON.stringify(next), 'KEEPTTL', 'XX')) === 'OK'
}

export type CollectedLogin =
  | {
      status:
        | typeof CliLoginStatus.Pending
        | typeof CliLoginStatus.Denied
        | typeof CliLoginStatus.Expired
    }
  | {
      status: typeof CliLoginStatus.Approved
      secret: string
      abilities: ApiTokenAbility[]
      /** For a GitHub login only. */
      git?: GitIdentity
    }
  | { status: 'limit' }

/**
 * The CLI's poll. An approved login is collected once: the device key is taken with `GETDEL`, so
 * two polls at once never make two tokens, and the login is gone afterwards whatever happens.
 */
export async function collectCliLogin(deviceCode: string): Promise<CollectedLogin> {
  const device = hashOf(deviceCode)
  const userCode = await redis.get(deviceKey(device))
  const login = userCode ? await read(userCode) : null
  if (!userCode || !login || login.device !== device) return { status: CliLoginStatus.Expired }
  if (login.status === CliLoginStatus.Pending) return { status: CliLoginStatus.Pending }

  if ((await redis.getdel(deviceKey(device))) === null) return { status: CliLoginStatus.Expired }
  await redis.del(codeKey(userCode))
  if (login.status !== CliLoginStatus.Approved) return { status: CliLoginStatus.Denied }

  const user = await User.find(login.userId)
  if (!user) return { status: CliLoginStatus.Expired }
  const { grant } = login
  // Approved by the version before this one, which kept no grant: the CLI starts again.
  if (!grant) return { status: CliLoginStatus.Expired }
  if (grant.kind === 'github') {
    const key = { name: `GitHub CLI on ${login.client}`, expiresInDays: CLI_LOGIN_TOKEN_DAYS }
    const minted = await mintGithubAgentKey(user, key, grant)
    if (minted.status === 'gone') return { status: CliLoginStatus.Expired }
    if (minted.status === 'limit') return { status: 'limit' }
    return {
      status: CliLoginStatus.Approved,
      secret: minted.secret,
      abilities: [ApiTokenAbility.Github],
      git: grant.git,
    }
  }
  const minted = await mintApiToken(user, {
    name: `CLI on ${login.client}`,
    abilities: grant.abilities,
    expiresInDays: CLI_LOGIN_TOKEN_DAYS,
  })
  if (!minted) return { status: 'limit' }
  return { status: CliLoginStatus.Approved, secret: minted.secret, abilities: grant.abilities }
}
