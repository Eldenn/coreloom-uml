import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ExitCode } from '../src/errors.ts'
import { githubCredential, githubLogin, githubRun, githubRunArgs } from '../src/github.ts'
import { logout } from '../src/instance.ts'
import { MANIFEST_FILE } from '../src/manifest.ts'
import { type CommandRunner, runCommand } from '../src/run-command.ts'
import {
  gitConfigPath,
  storeApiKey,
  storeGithubLogin,
  storeInstance,
  storeSecretsKey,
  userConfigPath,
} from '../src/settings.ts'
import { isSecureUrl } from '../src/tools-api.ts'
import { API_KEY, FixtureApi, GITHUB_KEY, recordingIo, SECRETS_KEY, tempDir } from './fixtures.ts'

const TOKEN = 'ghu_fixture-token'

let api: FixtureApi
let dir: Awaited<ReturnType<typeof tempDir>>
let env: NodeJS.ProcessEnv

beforeEach(async () => {
  api = new FixtureApi()
  await api.start()
  dir = await tempDir()
  env = { XDG_CONFIG_HOME: join(dir.path, 'config'), PATH: process.env.PATH }
})

afterEach(async () => {
  await api.stop()
  await dir.cleanup()
})

const storeGithubKey = (key: string, apiUrl: string, into: NodeJS.ProcessEnv) =>
  storeGithubLogin({ key, apiUrl, git: { name: 'Ada Lovelace', email: 'ada@example.com' } }, into)

/** A repository pulled for project 7 of the fixture API. */
async function repository(manifest: Record<string, unknown> = {}) {
  const root = join(dir.path, 'repo')
  await mkdir(join(root, '.coreloom'), { recursive: true })
  await writeFile(
    join(root, MANIFEST_FILE),
    JSON.stringify({
      apiUrl: api.url,
      configId: 3,
      projectId: 7,
      generationId: 1,
      revision: 1,
      files: [],
      ...manifest,
    }),
  )
  return root
}

const tokenRequests = () => api.requests.filter(({ url }) => url === '/github/agent-token')

/** Writes a program that records its arguments and environment, then ends with code 7. */
async function recordingProgram() {
  const script = join(dir.path, 'program.mjs')
  const out = join(dir.path, 'seen.json')
  await writeFile(
    script,
    `import { writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(out)}, JSON.stringify({ args: process.argv.slice(2), env: process.env }))
process.exit(7)
`,
  )
  return { script, seen: async () => JSON.parse(await readFile(out, 'utf8')) }
}

/** The message a command fails with, checked to hold neither the key nor the token. */
async function refusal(command: Promise<unknown>): Promise<string> {
  const error = await command.then(
    () => null,
    (reason: unknown) => reason,
  )
  if (!(error instanceof Error)) throw new Error('The command did not fail.')
  expect(error.name).toBe('CliError')
  expect(error.message).not.toContain(GITHUB_KEY)
  expect(error.message).not.toContain(TOKEN)
  return error.message
}

describe('github run', () => {
  it('gives the token to the child only, with its arguments unchanged, and answers its code', async () => {
    await storeGithubKey(GITHUB_KEY, api.url, env)
    const program = await recordingProgram()
    const inherited = {
      ...env,
      GH_TOKEN: 'inherited',
      GITHUB_TOKEN: 'inherited',
      GH_ENTERPRISE_TOKEN: 'inherited',
      GITHUB_ENTERPRISE_TOKEN: 'inherited',
    }
    const before = { ...inherited }
    const args = ['pr', 'create', '--help', '-h', '--no-color', '--', '--title=a b', '$(id)', '']

    const code = await githubRun({
      command: process.execPath,
      args: [program.script, ...args],
      env: inherited,
    })

    expect(code).toBe(7)
    const seen = await program.seen()
    expect(seen.args).toEqual(args)
    expect(seen.env).toMatchObject({
      GH_TOKEN: TOKEN,
      GH_PROMPT_DISABLED: '1',
      GH_NO_UPDATE_NOTIFIER: '1',
      PATH: env.PATH,
    })
    for (const name of ['GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) {
      expect(seen.env).not.toHaveProperty(name)
    }
    expect(JSON.stringify(seen)).not.toContain(GITHUB_KEY)
    expect(inherited).toEqual(before)
    expect(process.env.GH_TOKEN).not.toBe(TOKEN)
  })

  it('asks for a token each time', async () => {
    await storeGithubKey(GITHUB_KEY, api.url, env)
    const command = { command: process.execPath, args: ['-e', ''], env }
    expect(await githubRun(command)).toBe(0)
    expect(await githubRun(command)).toBe(0)
    expect(tokenRequests()).toHaveLength(2)
  })

  it('passes a signal on to the child, and answers how it ended', async () => {
    await storeGithubKey(GITHUB_KEY, api.url, env)
    const ready = join(dir.path, 'ready')
    const before = process.listeners('SIGTERM')
    const running = githubRun({
      command: process.execPath,
      args: [
        '-e',
        `require('node:fs').writeFileSync(${JSON.stringify(ready)}, ''); setInterval(() => {}, 1000)`,
      ],
      env,
    })
    await vi.waitFor(() => stat(ready), { timeout: 10_000 })
    // Called directly: a real signal would reach the test runner too.
    const added = process.listeners('SIGTERM').filter((listener) => !before.includes(listener))
    for (const listener of added) listener('SIGTERM')
    expect(await running).toBe(128 + 15)
    expect(process.listeners('SIGTERM')).toEqual(before)
  })

  it('says which program is missing', async () => {
    await storeGithubKey(GITHUB_KEY, api.url, env)
    expect(
      await refusal(githubRun({ command: 'surely-not-installed-anywhere', args: [], env })),
    ).toMatch(/surely-not-installed-anywhere was not found/)
  })

  it('sends the key to the API it was stored for, whatever the environment names', async () => {
    await storeGithubKey(GITHUB_KEY, api.url, env)
    const other = new FixtureApi()
    await other.start()
    try {
      await githubRun({
        command: process.execPath,
        args: ['-e', ''],
        env: { ...env, CORELOOM_UML_API_URL: other.url, CORELOOM_UML_API_KEY: API_KEY },
      })
      expect(other.requests).toEqual([])
      expect(tokenRequests()).toEqual([
        { url: '/github/agent-token', authorization: `Bearer ${GITHUB_KEY}` },
      ])
    } finally {
      await other.stop()
    }
  })

  it('never takes the key from the environment, nor one it cannot send', async () => {
    const command = { command: process.execPath, args: ['-e', ''] }
    expect(
      await refusal(githubRun({ ...command, env: { ...env, CORELOOM_UML_API_KEY: GITHUB_KEY } })),
    ).toMatch(/run "coreloom-uml login --github"/)

    await storeGithubKey(GITHUB_KEY, api.url, env)
    const path = userConfigPath(env)
    // `fetch` would quote it whole in its error.
    const config = JSON.parse(await readFile(path, 'utf8'))
    await writeFile(path, JSON.stringify({ ...config, githubKey: `${GITHUB_KEY}\0` }))
    expect(await refusal(githubRun({ ...command, env }))).toMatch(/login --github/)
    expect(api.requests).toEqual([])
  })

  it('sends the key over HTTPS or to this machine only, without following a redirect', async () => {
    await storeGithubKey(GITHUB_KEY, 'http://uml.example.com', env)
    const fetch = vi.fn()
    const command = { command: process.execPath, args: ['-e', ''], env }
    expect(await refusal(githubRun({ ...command, fetch }))).toMatch(/HTTPS/)
    expect(fetch).not.toHaveBeenCalled()

    await storeGithubKey(GITHUB_KEY, api.url, env)
    api.status = 302
    expect(await refusal(githubRun(command))).toMatch(/redirect/)
  })

  it('says what to do when the API refuses, without control characters', async () => {
    await storeGithubKey(GITHUB_KEY, api.url, env)
    const command = { command: process.execPath, args: ['-e', ''], env }

    api.agentToken = { status: 401, body: { error: { message: 'Unauthorized' } } }
    expect(await refusal(githubRun(command))).toMatch(/run "coreloom-uml login --github"/)

    for (const status of [403, 404, 409, 422, 429, 502, 503]) {
      api.agentToken = { status, body: { error: { message: `Reason ${status}\u001b[2J` } } }
      expect(await refusal(githubRun(command))).toBe(`Reason ${status} [2J`)
    }

    api.agentToken = { status: 404, body: { error: { message: 'Not found' } } }
    expect(await refusal(githubRun(command))).toMatch(
      /GitHub for agents is turned off on this instance/,
    )

    api.agentToken = { status: 502, body: 'not an error body' }
    expect(await refusal(githubRun(command))).toMatch(/answered 502/)
  })

  it('refuses an answer that holds no usable token, without quoting it', async () => {
    await storeGithubKey(GITHUB_KEY, api.url, env)
    for (const body of [null, {}, { token: '' }, { token: `${TOKEN}\nhost=evil.test` }]) {
      api.agentToken = { status: 200, body }
      expect(
        await refusal(githubRun({ command: process.execPath, args: ['-e', ''], env })),
      ).toMatch(/Unexpected answer/)
    }
  })
})

describe('in a repository whose manifest names another API', () => {
  let other: FixtureApi
  const folder = process.cwd()
  beforeEach(async () => {
    other = new FixtureApi()
    await other.start()
    await storeGithubKey(GITHUB_KEY, api.url, env)
    process.chdir(await repository({ apiUrl: other.url }))
  })
  afterEach(async () => {
    process.chdir(folder)
    await other.stop()
  })

  const sentOnce = [{ url: '/github/agent-token', authorization: `Bearer ${GITHUB_KEY}` }]

  it('run sends the key to the stored API only', async () => {
    expect(await githubRun({ command: process.execPath, args: ['-e', ''], env })).toBe(0)
    expect(other.requests).toEqual([])
    expect(api.requests).toEqual(sentOnce)
  })

  it('credential sends the key to the stored API only', async () => {
    const input = Readable.from(['protocol=https\nhost=github.com\n\n'])
    const output = new PassThrough()
    await githubCredential({ operation: 'get', env, input, output })
    output.end()
    expect((await output.toArray()).join('')).toContain(TOKEN)
    expect(other.requests).toEqual([])
    expect(api.requests).toEqual(sentOnce)
  })
})

describe('githubRunArgs', () => {
  it('takes everything after the command as it is, even what this CLI would read', () => {
    expect(githubRunArgs(['github', 'run', '/usr/bin/gh', 'pr', '--help', '--no-pager'])).toEqual({
      command: '/usr/bin/gh',
      args: ['pr', '--help', '--no-pager'],
    })
  })

  it('leaves the rest to the command line parser', () => {
    for (const argv of [[], ['github'], ['github', 'run'], ['github', 'run', '--help'], ['pull']]) {
      expect(githubRunArgs(argv)).toBeNull()
    }
  })
})

describe('github credential', () => {
  async function credential(operation: string, stdin: string | Readable) {
    const output = new PassThrough()
    const command = githubCredential({
      operation,
      env,
      input: typeof stdin === 'string' ? Readable.from([Buffer.from(stdin)]) : stdin,
      output,
    })
    const outcome = await command.then(
      (code) => ({ code, message: null }),
      (error: unknown) => ({ code: null, message: error instanceof Error ? error.message : '' }),
    )
    output.end()
    return { ...outcome, printed: (await output.toArray()).join('') }
  }

  const GITHUB = 'protocol=https\nhost=github.com\n'

  it('answers the token for https://github.com', async () => {
    await storeGithubKey(GITHUB_KEY, api.url, env)
    expect(await credential('get', `capability[]=authtype\n${GITHUB}path=acme/shop\n\n`)).toEqual({
      code: ExitCode.Ok,
      message: null,
      printed: `username=x-access-token\npassword=${TOKEN}\n`,
    })
    // Without the blank line, up to the end.
    expect((await credential('get', GITHUB)).printed).toContain(TOKEN)
  })

  it('stops at the blank line, without waiting for the end', async () => {
    await storeGithubKey(GITHUB_KEY, api.url, env)
    const open = new PassThrough()
    open.write('protocol=https\nhost=git')
    open.write('hub.com\n')
    open.write('\nhost=evil.test\n')
    expect((await credential('get', open)).printed).toContain(TOKEN)
  })

  it.each([
    ['another host', 'get', 'protocol=https\nhost=gitlab.com\n\n'],
    ['a subdomain', 'get', 'protocol=https\nhost=gist.github.com\n\n'],
    ['a look-alike', 'get', 'protocol=https\nhost=github.com.evil.test\n\n'],
    ['a port', 'get', 'protocol=https\nhost=github.com:8443\n\n'],
    ['plain HTTP', 'get', 'protocol=http\nhost=github.com\n\n'],
    ['no protocol', 'get', 'host=github.com\n\n'],
    ['nothing', 'get', ''],
    [
      'a carriage return, which is no line end',
      'get',
      'protocol=https\nhost=evil.test\nwwwauth[]=x\rhost=github.com\n\n',
    ],
    ['store', 'store', `${GITHUB}username=x-access-token\npassword=x\n\n`],
    ['erase', 'erase', `${GITHUB}\n`],
    ['an operation it does not know', 'capability', `${GITHUB}\n`],
  ])('prints nothing and asks nothing for %s', async (_case, operation, stdin) => {
    await storeGithubKey(GITHUB_KEY, api.url, env)
    expect(await credential(operation, stdin)).toEqual({
      code: ExitCode.Ok,
      message: null,
      printed: '',
    })
    expect(api.requests).toEqual([])
  })

  it('tells Git to stop, with no credential, when it has none', async () => {
    const signedOut = await credential('get', `${GITHUB}\n`)
    expect(signedOut.printed).toBe('quit=1\n')
    expect(signedOut.message).toMatch(/login --github/)

    await storeGithubKey(GITHUB_KEY, api.url, env)
    api.agentToken = { status: 409, body: { error: { message: 'Connect it again.' } } }
    expect(await credential('get', `${GITHUB}\n`)).toEqual({
      code: null,
      message: 'Connect it again.',
      printed: 'quit=1\n',
    })
  })
})

describe('login --github', () => {
  const run: CommandRunner = async () => ({ code: null, stdout: '', stderr: '' })
  const approved = (git: unknown = { name: 'Ada Lovelace', email: 'ada@example.com' }) => ({
    status: 'approved',
    secret: GITHUB_KEY,
    abilities: ['github'],
    git,
  })

  const storedConfig = async () => JSON.parse(await readFile(userConfigPath(env), 'utf8'))

  it("asks for the manifest's project, and stores the key with its API beside the others", async () => {
    await storeApiKey(API_KEY, env)
    await storeSecretsKey(SECRETS_KEY, 'https://other.example.com', env)
    api.logins = [{ status: 'pending' }, approved()]
    const recorder = recordingIo({ interactive: true })

    let shownBefore = ''
    await githubLogin({
      cwd: await repository(),
      io: recorder.io,
      env,
      apiUrl: api.url,
      client: 'box',
      run: async () => {
        shownBefore = recorder.output()
        return { code: 0, stdout: '', stderr: '' }
      },
    })
    expect(shownBefore).toContain(api.url)

    expect(api.loginBodies[0]).toEqual({ client: 'box', github: { projectId: 7 } })
    expect(await storedConfig()).toEqual({
      apiKey: API_KEY,
      secretsKey: SECRETS_KEY,
      secretsApiUrl: 'https://other.example.com',
      githubKey: GITHUB_KEY,
      githubApiUrl: api.url,
    })
    expect((await stat(userConfigPath(env))).mode & 0o777).toBe(0o600)
    expect((await stat(gitConfigPath(env))).mode & 0o777).toBe(0o600)
    expect(recorder.output()).toContain('Your code: ABCD-EFGH')
    expect(recorder.output()).not.toContain(GITHUB_KEY)
  })

  it("takes its API from the flag, the environment or the person, never the manifest's", async () => {
    const other = new FixtureApi()
    await other.start()
    try {
      const cwd = await repository({ apiUrl: other.url })
      api.logins = [approved()]
      other.logins = [approved()]
      const { io } = recordingIo()

      expect(await refusal(githubLogin({ cwd, io, env, run }))).toMatch(/--api-url/)
      await expect(stat(userConfigPath(env))).rejects.toThrow(/ENOENT/)

      const asked = recordingIo({ interactive: true, picks: [api.url] })
      await githubLogin({ cwd, io: asked.io, env, run })
      expect(asked.questions[0]).toMatch(/Address/)
      expect((await storedConfig()).githubApiUrl).toBe(api.url)

      await githubLogin({ cwd, io, env: { ...env, CORELOOM_UML_API_URL: api.url }, run })
      const elsewhere = { ...env, CORELOOM_UML_API_URL: other.url }
      await githubLogin({ cwd, io, env: elsewhere, run, apiUrl: `${api.url}/` })
      expect((await storedConfig()).githubApiUrl).toBe(api.url)
      expect(api.loginBodies).toHaveLength(6)
      expect(other.requests).toEqual([])
    } finally {
      await other.stop()
    }
  })

  it.each([
    ['plain', 'Ada Lovelace', 'ada@example.com'],
    ['quotes and backslashes', 'Ada "The\\n" \\ Lovelace\\', '"a\\"b"@example.com'],
    ['comments and sections', '# ; ] [core] sshCommand = x', 'ada+#;[x]@example.com'],
    ['spaces and accents', '  Zoé  d’Été  ', 'zoé@example.com'],
  ])('writes an identity Git reads back as it is: %s', async (_case, name, email) => {
    api.logins = [approved({ name, email })]
    await githubLogin({
      cwd: await repository(),
      io: recordingIo().io,
      env,
      run,
      apiUrl: api.url,
    })
    const listed = await runCommand(
      'git',
      ['config', '--file', gitConfigPath(env), '--list', '--null'],
      { cwd: dir.path, env: { PATH: process.env.PATH, HOME: dir.path } },
    )
    expect(listed).toEqual({
      code: 0,
      stdout: `user.name\n${name}\0user.email\n${email}\0`,
      stderr: '',
    })
  })

  it.each([
    ['a line feed', { name: 'Ada\n[core]', email: 'ada@example.com' }],
    ['a null character', { name: 'Ada', email: 'ada\0@example.com' }],
    ['a line separator', { name: 'Ada\u2028', email: 'ada@example.com' }],
    ['an empty name', { name: '', email: 'ada@example.com' }],
    ['no identity', undefined],
  ])('stores nothing when the identity holds %s', async (_case, git) => {
    api.logins = [{ ...approved(), git }]
    const cwd = await repository()
    await refusal(githubLogin({ cwd, io: recordingIo().io, env, run, apiUrl: api.url }))
    await expect(stat(userConfigPath(env))).rejects.toThrow(/ENOENT/)
    await expect(stat(gitConfigPath(env))).rejects.toThrow(/ENOENT/)
  })

  it('stores nothing when the key is not one, and says what a key looks like', async () => {
    api.logins = [{ ...approved(), secret: 'clu_not\0a-key' }]
    const cwd = await repository()
    const message = await refusal(
      githubLogin({ cwd, io: recordingIo().io, env, run, apiUrl: api.url }),
    )
    expect(message).toMatch(/plain ASCII characters without spaces/)
    await expect(stat(userConfigPath(env))).rejects.toThrow(/ENOENT/)
    await expect(stat(gitConfigPath(env))).rejects.toThrow(/ENOENT/)
  })

  it('starts no sign-in while the configuration cannot be read', async () => {
    await storeApiKey(API_KEY, env)
    await writeFile(userConfigPath(env), '{ not JSON')
    api.logins = [approved()]
    const cwd = await repository()
    expect(
      await refusal(githubLogin({ cwd, io: recordingIo().io, env, run, apiUrl: api.url })),
    ).toMatch(/not valid JSON/)
    expect(api.requests).toEqual([])
    await expect(stat(gitConfigPath(env))).rejects.toThrow(/ENOENT/)
  })

  it('needs a project in the manifest, and says to pull for one', async () => {
    const { io } = recordingIo()
    expect(await refusal(githubLogin({ cwd: dir.path, io, env, run }))).toMatch(/pull --project/)
    const cwd = await repository({ projectId: undefined })
    expect(await refusal(githubLogin({ cwd, io, env, run }))).toMatch(/pull --project/)
    expect(api.requests).toEqual([])
  })

  it('refuses an instance in plain HTTP, and one that gives no GitHub key', async () => {
    const cwd = await repository()
    const { io } = recordingIo()
    expect(
      await refusal(githubLogin({ cwd, io, env, run, apiUrl: 'http://uml.example.com' })),
    ).toMatch(/HTTPS/)

    const here = { cwd, io, env, run, apiUrl: api.url }
    expect(await refusal(githubLogin(here))).toMatch(/no GitHub sign-in/)
    api.logins = [{ ...approved(), abilities: ['read'], git: undefined }]
    expect(await refusal(githubLogin(here))).toMatch(/no GitHub sign-in.*[Rr]evoke/)
    await expect(stat(userConfigPath(env))).rejects.toThrow(/ENOENT/)
  })

  it('says what may have ended an approved login', async () => {
    api.logins = [{ status: 'expired' }]
    expect(
      await refusal(
        githubLogin({
          cwd: await repository(),
          io: recordingIo().io,
          env,
          run,
          apiUrl: api.url,
        }),
      ),
    ).toMatch(/expired.*GitHub connection.*coreloom-uml login --github/)
  })
})

describe('logout', () => {
  const { io, output } = recordingIo()

  it('forgets the GitHub key of the instance with its identity, and the account key', async () => {
    await storeInstance(api.url, API_KEY, env)
    await storeGithubKey(GITHUB_KEY, api.url, env)
    expect(await logout({ io, env, apiUrl: api.url })).toBe(ExitCode.Ok)
    expect(JSON.parse(await readFile(userConfigPath(env), 'utf8'))).toEqual({ instances: {} })
    await expect(stat(gitConfigPath(env))).rejects.toThrow(/ENOENT/)
    expect(output()).toMatch(/GitHub.*Revoke them in the app/)
  })

  it('forgets a GitHub key alone', async () => {
    await storeGithubKey(GITHUB_KEY, api.url, env)
    expect(await logout({ io, env, apiUrl: api.url })).toBe(ExitCode.Ok)
    expect(JSON.parse(await readFile(userConfigPath(env), 'utf8'))).toEqual({})
    await expect(stat(gitConfigPath(env))).rejects.toThrow(/ENOENT/)
  })

  it('keeps the GitHub key of another instance', async () => {
    await storeInstance('https://other.example.com', API_KEY, env)
    await storeGithubKey(GITHUB_KEY, api.url, env)
    await logout({ io, env, apiUrl: 'https://other.example.com' })
    expect(JSON.parse(await readFile(userConfigPath(env), 'utf8'))).toMatchObject({
      githubKey: GITHUB_KEY,
      githubApiUrl: api.url,
    })
    expect((await stat(gitConfigPath(env))).isFile()).toBe(true)
  })
})

describe('the command line', () => {
  const { argv, exitCode } = process

  /** Runs `src/index.ts` as the shell would, up to its exit code. */
  async function commandLine(...args: string[]) {
    vi.stubGlobal('__CLI_VERSION__', '0.0.0-test')
    vi.stubEnv('XDG_CONFIG_HOME', env.XDG_CONFIG_HOME)
    vi.stubEnv('CORELOOM_UML_API_URL', undefined)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {})
    process.argv = [process.execPath, 'coreloom-uml', ...args]
    process.exitCode = undefined
    vi.resetModules()
    await import('../src/index.ts')
    await vi.waitFor(() => expect(process.exitCode).toBeDefined(), { timeout: 10_000 })
    return {
      code: process.exitCode,
      errors: errors.mock.calls.flat().join('\n'),
      logs: logs.mock.calls.flat().join('\n'),
    }
  }

  afterEach(() => {
    process.argv = argv
    process.exitCode = exitCode
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('refuses login --github --with-token', async () => {
    const { code, errors } = await commandLine('login', '--github', '--with-token')
    expect(code).toBe(ExitCode.Error)
    expect(errors).toMatch(/leave --with-token out/)
  })

  it('leaves --help after the command to the command', async () => {
    await storeGithubKey(GITHUB_KEY, api.url, env)
    const program = await recordingProgram()
    const run = ['github', 'run', process.execPath, program.script]
    expect(await commandLine(...run, 'pr', '--help')).toEqual({ code: 7, errors: '', logs: '' })
    expect((await program.seen()).args).toEqual(['pr', '--help'])
  })
})

describe('isSecureUrl', () => {
  it('takes HTTPS, and plain HTTP to this machine or, from a container, its host', () => {
    expect(isSecureUrl('https://uml.example.com')).toBe(true)
    expect(isSecureUrl('http://localhost:3333')).toBe(true)
    expect(isSecureUrl('http://host.docker.internal:3333')).toBe(true)
    expect(isSecureUrl('http://host.docker.internal.evil.test')).toBe(false)
    expect(isSecureUrl('http://uml.example.com')).toBe(false)
  })
})
