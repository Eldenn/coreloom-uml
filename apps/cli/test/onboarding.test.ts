import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { doctor } from '../src/doctor.ts'
import { ExitCode } from '../src/errors.ts'
import { init } from '../src/init.ts'
import { login, logout } from '../src/instance.ts'
import { MANIFEST_FILE, readManifest } from '../src/manifest.ts'
import type { CommandRunner } from '../src/run-command.ts'
import { resolveApiKey, userConfigPath } from '../src/settings.ts'
import { API_KEY, FixtureApi, file, generation, recordingIo, tempDir } from './fixtures.ts'

let api: FixtureApi
let repo: Awaited<ReturnType<typeof tempDir>>
let home: Awaited<ReturnType<typeof tempDir>>
let env: NodeJS.ProcessEnv

beforeEach(async () => {
  api = new FixtureApi()
  await api.start()
  api.current = {
    ...generation(5, [file('AGENTS.md', 'Be kind.'), file('.githooks/pre-commit', 'true')]),
    agentConfigId: 3,
    projectId: 7,
  }
  repo = await tempDir()
  home = await tempDir()
  env = { XDG_CONFIG_HOME: home.path }
})

afterEach(async () => {
  await api.stop()
  await repo.cleanup()
  await home.cleanup()
})

describe('login', () => {
  it('asks for the instance and the key, checks it, and stores it for that instance', async () => {
    const { io, questions } = recordingIo({
      interactive: true,
      picks: [`${api.url}/`],
      stdin: API_KEY,
    })
    await login({ io, env })

    expect(questions[0]).toMatch(/Address/)
    expect(api.requests.at(-1)).toEqual({
      url: '/agent-configs?perPage=100',
      authorization: `Bearer ${API_KEY}`,
    })
    expect(await resolveApiKey(env, api.url)).toBe(API_KEY)
    expect(await resolveApiKey(env, 'https://other.test')).toBeNull()

    expect(await logout({ io, env })).toBe(ExitCode.Ok)
    expect(await resolveApiKey(env, api.url)).toBeNull()
  })

  it('gets the key through the browser, opening the page and waiting for the answer', async () => {
    api.logins = [
      { status: 'pending' },
      { status: 'approved', secret: API_KEY, abilities: ['read'] },
    ]
    const opened: string[][] = []
    const run: CommandRunner = async (command, args) => {
      opened.push([command, ...args])
      return { code: 0, stdout: '', stderr: '' }
    }
    const recording = recordingIo({ interactive: true })
    await login({ io: recording.io, env, apiUrl: api.url, run, client: 'laptop' })

    expect(recording.output()).toMatch(/Your code: ABCD-EFGH/)
    expect(opened.at(-1)?.at(-1)).toBe('https://uml.test/cli/login?code=ABCD-EFGH')
    expect(api.loginBodies).toEqual([
      { client: 'laptop' },
      { deviceCode: 'device-secret' },
      { deviceCode: 'device-secret' },
    ])
    expect(await resolveApiKey(env, api.url)).toBe(API_KEY)
  })

  it('says so when the login is denied, and stores nothing', async () => {
    api.logins = [{ status: 'denied' }]
    const { io } = recordingIo({ interactive: true })
    const run: CommandRunner = async () => ({ code: null, stdout: '', stderr: '' })
    await expect(login({ io, env, apiUrl: api.url, run })).rejects.toThrow(/denied/)
    expect(await resolveApiKey(env, api.url)).toBeNull()
  })

  it('takes a pasted key with withToken, or when the instance has no browser login', async () => {
    api.logins = [{ status: 'denied' }]
    const pasted = recordingIo({ interactive: true, stdin: API_KEY })
    await login({ io: pasted.io, env, apiUrl: api.url, withToken: true })
    expect(api.loginBodies).toEqual([])

    api.logins = null
    const older = recordingIo({ interactive: true, stdin: API_KEY })
    await login({
      io: older.io,
      env,
      apiUrl: api.url,
      run: async () => ({ code: 0, stdout: '', stderr: '' }),
    })
    expect(older.output()).toMatch(/no browser login yet/)
    expect(await resolveApiKey(env, api.url)).toBe(API_KEY)
  })

  it('stores nothing when the instance refuses the key', async () => {
    api.status = 401
    const { io } = recordingIo({ stdin: API_KEY })
    await expect(login({ io, env, apiUrl: api.url })).rejects.toThrow(/refused/)
    await expect(readFile(userConfigPath(env), 'utf8')).rejects.toThrow(/ENOENT/)
  })
})

const SHOP = { id: 7, name: 'Shop' }
const BLOG = { id: 8, name: 'Blog' }

describe('init', () => {
  it('logs in when needed, picks the only conventions and pulls them', async () => {
    const recording = recordingIo({ interactive: true, picks: [api.url], stdin: API_KEY })
    expect(await init({ cwd: repo.path, io: recording.io, env, yes: true })).toBe(ExitCode.Ok)

    expect(await readManifest(repo.path)).toMatchObject({
      apiUrl: api.url,
      configId: 3,
      projectId: 7,
    })
    expect(await readFile(join(repo.path, 'AGENTS.md'), 'utf8')).toMatch(/Be kind\./)
    expect(recording.output()).toMatch(/git config core.hooksPath .githooks/)

    // Set up already: nothing asked, nothing pulled again.
    const again = recordingIo({ interactive: true })
    expect(await init({ cwd: repo.path, io: again.io, env })).toBe(ExitCode.Ok)
    expect(again.output()).toMatch(/already set up/)
  })

  it('lets you pick among several, shared ones once per project, those without one last', async () => {
    api.configs = [
      { id: 9, name: 'Other', projects: [] },
      { id: 3, name: 'Shop conventions', projects: [SHOP, BLOG] },
    ]
    const { io, questions } = recordingIo({ interactive: true, picks: ['3/7'] })
    await init({ cwd: repo.path, io, apiUrl: api.url, dryRun: true, ...withKey() })

    expect(questions.at(-1)).toMatch(
      /\[Shop: Shop conventions \| Blog: Shop conventions \| Other\]/,
    )
    expect(api.requests.at(-1)?.url).toBe('/projects/7/agent-config/generations/latest')
    expect(await readManifest(repo.path)).toBeNull()
  })

  it('lists the choices instead of asking, without a terminal', async () => {
    api.configs = [
      { id: 9, name: 'Other', projects: [] },
      { id: 3, name: 'Shop conventions', projects: [SHOP, BLOG] },
    ]
    const { io } = recordingIo()
    await expect(init({ cwd: repo.path, io, apiUrl: api.url, ...withKey() })).rejects.toThrow(
      /pull --project 7 {2}Shop: Shop conventions[\s\S]*pull --config 9 {2}Other/,
    )
  })

  it('names the project of conventions listed by an older instance', async () => {
    api.configs = [{ id: 3, name: 'Shop conventions', projectId: 7 }]
    await init({ cwd: repo.path, io: recordingIo().io, apiUrl: api.url, yes: true, ...withKey() })
    expect(await readManifest(repo.path)).toMatchObject({ projectId: 7 })
  })

  it('says what to do when the account has no conventions', async () => {
    api.configs = []
    const { io } = recordingIo()
    await expect(init({ cwd: repo.path, io, apiUrl: api.url, ...withKey() })).rejects.toThrow(
      /No agent conventions/,
    )
  })
})

describe('doctor', () => {
  const git =
    (hooksPath: string): CommandRunner =>
    async () => ({ code: 0, stdout: `${hooksPath}\n`, stderr: '' })

  it('passes once the repository is set up and the hooks are on', async () => {
    await init({ cwd: repo.path, io: recordingIo().io, apiUrl: api.url, yes: true, ...withKey() })
    const recording = recordingIo()
    const code = await doctor({
      cwd: repo.path,
      io: recording.io,
      run: git('.githooks'),
      nodeVersion: '22.1.0',
      ...withKey(),
    })
    expect(recording.output()).toMatch(/✔ Up to date[\s\S]*✔ Git runs the hooks[\s\S]*All good/)
    expect(code).toBe(ExitCode.Ok)
  })

  it('warns about a newer generation and hooks Git ignores, and fails without a key', async () => {
    await init({ cwd: repo.path, io: recordingIo().io, apiUrl: api.url, yes: true, ...withKey() })
    api.current = generation(6, [file('AGENTS.md', 'Be kinder.')])
    const warned = recordingIo()
    expect(
      await doctor({
        cwd: repo.path,
        io: warned.io,
        run: git(''),
        nodeVersion: '22.1.0',
        ...withKey(),
      }),
    ).toBe(ExitCode.Ok)
    expect(warned.output()).toMatch(/! A newer generation exists \(#6\)/)
    expect(warned.output()).toMatch(/! Git does not run the hooks/)

    const failed = recordingIo()
    expect(
      await doctor({ cwd: repo.path, io: failed.io, env, run: git(''), nodeVersion: '20.0.0' }),
    ).toBe(ExitCode.Error)
    expect(failed.output()).toMatch(/✖ Node.js 20.0.0[\s\S]*✖ No API key for/)
  })

  it('points to init outside a set-up repository', async () => {
    await mkdir(join(repo.path, 'empty'))
    const recording = recordingIo()
    await doctor({ cwd: join(repo.path, 'empty'), io: recording.io, apiUrl: api.url, ...withKey() })
    expect(recording.output()).toMatch(new RegExp(`! No ${MANIFEST_FILE.replace('.', '\\.')} here`))
  })
})

/** The key in the environment, as in CI, with an empty configuration folder. */
function withKey() {
  return { env: { ...env, CORELOOM_UML_API_KEY: API_KEY } }
}
