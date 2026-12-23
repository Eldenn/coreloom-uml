import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CONTAINER_IMAGE } from '@coreloom-uml/catalog'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ExitCode } from '../src/errors.ts'
import { type PullOptions, pull } from '../src/pull.ts'
import type { CommandRunner } from '../src/run-command.ts'
import { storeInstance } from '../src/settings.ts'
import {
  API_KEY,
  FixtureApi,
  GITHUB_KEY,
  generation,
  recordingIo,
  settingsFile,
  tempDir,
} from './fixtures.ts'

const VOLUME = 'coreloom-uml-github-host.docker.internal-3333-7'
const CONTAINER_URL = 'http://host.docker.internal:3333'
const OLD_KEY = 'clu_fixture-expired'

let api: FixtureApi
let dir: Awaited<ReturnType<typeof tempDir>>
let env: NodeJS.ProcessEnv

/** Docker with one volume, kept in memory; `null` for a volume that does not exist. */
class FakeDocker {
  volume: Record<string, unknown> | null = null
  gitconfig = ''
  image = true
  /** Answers every command this way instead. */
  broken: { code: number | null; stderr: string } | null = null
  writeFails = false
  readonly calls: string[][] = []
  readonly opened: string[] = []

  readonly run: CommandRunner = async (command, args, options) => {
    const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' })
    if (command !== 'docker') {
      this.opened.push(args.at(-1) ?? '')
      return ok()
    }
    this.calls.push([...args])
    if (this.broken) return { stdout: '', ...this.broken }
    if (args[0] === 'volume') return ok(this.volume ? `${VOLUME}-old\n${VOLUME}\n` : '')
    if (args[0] === 'image') return { ...ok(), code: this.image ? 0 : 1 }
    if (args[0] === 'pull') {
      this.image = true
      return ok()
    }
    if (args.includes('--entrypoint=cat')) return ok(JSON.stringify(this.volume))
    if (this.writeFails) return { code: 1, stdout: '', stderr: 'warning\nno space left\n' }
    const [config = '', ...identity] = (options.input ?? '').split('\n')
    this.volume = JSON.parse(config)
    this.gitconfig = identity.join('\n')
    return ok()
  }

  get writes() {
    return this.calls.filter((args) => args.includes('--entrypoint=sh')).length
  }
}

let docker: FakeDocker

const devcontainer = (volume = VOLUME) =>
  settingsFile(
    '.devcontainer/devcontainer.json',
    JSON.stringify({
      mounts: [
        'source=x,target=/workspace,type=bind',
        `source=${volume},target=/home/node/.config/coreloom-uml,type=volume`,
      ],
      containerEnv: { CORELOOM_UML_API_URL: CONTAINER_URL },
    }),
  )

beforeEach(async () => {
  api = new FixtureApi()
  await api.start()
  dir = await tempDir()
  env = { XDG_CONFIG_HOME: join(dir.path, 'config') }
  docker = new FakeDocker()
  await storeInstance(api.url, API_KEY, env)
  api.current = { ...generation(1, [devcontainer()]), agentConfigId: 3, projectId: 7 }
  api.logins = [
    {
      status: 'approved',
      secret: GITHUB_KEY,
      abilities: ['github'],
      git: { name: 'Ada "A" Lovelace', email: 'ada@example.com' },
    },
  ]
})

afterEach(async () => {
  await api.stop()
  await dir.cleanup()
})

async function run(options: Partial<PullOptions> = {}, interactive = true) {
  const cwd = join(dir.path, 'repo')
  await mkdir(cwd, { recursive: true })
  const recorder = recordingIo({ interactive, answers: [true, true] })
  const code = await pull({ cwd, io: recorder.io, env, project: '7', run: docker.run, ...options })
  expect(code).toBe(ExitCode.Ok)
  expect(recorder.output()).not.toContain(GITHUB_KEY)
  expect(JSON.stringify(docker.calls)).not.toContain('clu_')
  return recorder.output()
}

describe('pull, for a container with the GitHub CLI', () => {
  it('signs the container in after one approval, then asks nothing', async () => {
    expect(await run()).toContain('Signed in to GitHub')

    expect(api.loginBodies[0]).toMatchObject({ github: { projectId: 7 } })
    expect(docker.opened).toHaveLength(1)
    expect(docker.volume).toEqual({ githubKey: GITHUB_KEY, githubApiUrl: CONTAINER_URL })
    expect(docker.gitconfig).toBe(
      '[user]\n\tname = "Ada \\"A\\" Lovelace"\n\temail = "ada@example.com"\n',
    )

    expect(await run()).toContain('is signed in to GitHub')
    expect(docker.opened).toHaveLength(1)
    expect(docker.writes).toBe(1)
    expect(api.requests.filter(({ url }) => url === '/github/agent-token')).toEqual([])
  })

  it('shows the helper containers the volume only, without network, from its own image', async () => {
    await run()
    await run()
    const runs = docker.calls.filter(([command]) => command === 'run')
    expect(runs).toHaveLength(2)
    for (const args of runs) {
      expect(args).toContain('--network=none')
      expect(args).toContain(CONTAINER_IMAGE)
      expect(args.filter((arg) => /^(--volume|-v|--mount)/.test(arg))).toEqual([
        `--volume=${VOLUME}:/access`,
      ])
    }
  })

  it('asks again once the key is refused, and keeps what else the volume holds', async () => {
    docker.volume = { apiKey: 'other', githubKey: OLD_KEY, githubApiUrl: CONTAINER_URL }
    await run()
    expect(docker.volume).toEqual({
      apiKey: 'other',
      githubKey: GITHUB_KEY,
      githubApiUrl: CONTAINER_URL,
    })
  })

  it('never sends a key of the volume stored for another instance', async () => {
    docker.volume = { githubKey: OLD_KEY, githubApiUrl: 'https://other.example.com' }
    await run()
    expect(api.requests.some(({ authorization }) => authorization?.includes(OLD_KEY))).toBe(false)
    expect(docker.volume).toMatchObject({ githubKey: GITHUB_KEY })
  })

  it('downloads the image before asking for an approval', async () => {
    docker.image = false
    await run()
    const [pulled, written] = ['pull', 'run'].map((name) =>
      docker.calls.findIndex(([command]) => command === name),
    )
    expect(pulled).toBeGreaterThan(-1)
    expect(written).toBeGreaterThan(pulled ?? 0)
  })

  it.each([
    ['without a terminal', { yes: true }, false],
    ['with --yes', { yes: true }, true],
  ])('opens nothing %s, and says what to run', async (_name, options, interactive) => {
    expect(await run(options, interactive)).toContain('coreloom-uml login --github')
    expect(docker.opened).toEqual([])
    expect(api.loginBodies).toEqual([])
  })

  it.each([
    [{ code: null, stderr: 'spawn docker ENOENT' }, 'Docker was not found'],
    [{ code: 1, stderr: 'Cannot connect to the Docker daemon' }, 'Cannot connect to the Docker'],
  ])('only warns when Docker cannot be used', async (broken, message) => {
    docker.broken = broken
    expect(await run()).toContain(message)
    expect(api.loginBodies).toEqual([])
  })

  it('only warns when the approval is denied, or its key cannot be stored', async () => {
    docker.writeFails = true
    expect(await run()).toMatch(/no space left.*Revoke it in the app/)
    api.logins = [{ status: 'denied' }]
    expect(await run()).toContain('denied in the browser')
    expect(docker.volume).toBeNull()
  })

  it('does not sign in to an instance only the manifest names', async () => {
    const other = { XDG_CONFIG_HOME: join(dir.path, 'other') }
    await mkdir(join(dir.path, 'other', 'coreloom-uml'), { recursive: true })
    await writeFile(
      join(dir.path, 'other', 'coreloom-uml', 'config.json'),
      JSON.stringify({ apiKey: API_KEY }),
    )
    await run({ env: other, apiUrl: api.url, yes: true })
    docker.calls.length = 0
    expect(await run({ env: other })).toContain('coreloom-uml login --api-url')
    expect(docker.calls).toEqual([])
    expect(api.loginBodies).toEqual([])
  })

  it('does nothing in the container itself, in a dry run, or for a container of its own', async () => {
    await run({ dryRun: true })
    await run({ env: { ...env, CORELOOM_UML_API_URL: CONTAINER_URL }, apiUrl: api.url })
    for (const volume of [`coreloom-uml-$\{devcontainerId}`, '/etc', `${VOLUME}:/etc`]) {
      api.current = { ...generation(2, [devcontainer(volume)]), agentConfigId: 3, projectId: 7 }
      await run()
    }
    expect(docker.calls).toEqual([])
  })
})
