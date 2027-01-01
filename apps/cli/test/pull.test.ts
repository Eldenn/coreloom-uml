import { mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  HASH_MARKERS,
  hashManagedBlock,
  SLASH_MARKERS,
  wrapManagedBlock,
} from '@coreloom-uml/catalog'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CliError, ExitCode } from '../src/errors.ts'
import {
  LEGACY_MANIFEST_FILE,
  MANIFEST_FILE,
  readManifest,
  writeManifest,
} from '../src/manifest.ts'
import { type PullOptions, pull } from '../src/pull.ts'
import {
  API_KEY,
  FixtureApi,
  file,
  generation,
  recordingIo,
  roleFile,
  settingsFile,
  tempDir,
} from './fixtures.ts'

const AGENTS = 'AGENTS.md'
const POINTER = 'docs/POINTER.md'

let api: FixtureApi
let dir: Awaited<ReturnType<typeof tempDir>>

beforeEach(async () => {
  api = new FixtureApi()
  await api.start()
  dir = await tempDir()
})

afterEach(async () => {
  await api.stop()
  await dir.cleanup()
})

const read = (path: string) => readFile(join(dir.path, path), 'utf8')
const exists = (path: string) =>
  stat(join(dir.path, path)).then(
    () => true,
    () => false,
  )

function run(options: Partial<PullOptions> = {}, io = recordingIo().io) {
  return pull({
    cwd: dir.path,
    io,
    env: { CORELOOM_UML_API_KEY: API_KEY, XDG_CONFIG_HOME: join(dir.path, '.config') },
    fetch,
    apiUrl: api.url,
    config: '3',
    ...options,
  })
}

const first = generation(1, [file(AGENTS, '# Conventions\n\n- One'), file(POINTER, '@AGENTS.md')])

describe('the place of the manifest', () => {
  const WORKFLOW = '.github/workflows/agent-conventions.yml'
  const workflow = (version: string) => {
    const block = wrapManagedBlock(`run: npm install @coreloom-uml/cli@${version}`, HASH_MARKERS)
    return { ...file(WORKFLOW, ''), content: `${block}\n`, blockHash: hashManagedBlock(block) }
  }
  const olderManifest = () =>
    writeManifest(
      dir.path,
      { configId: 3, generationId: 0, revision: 0, files: [] },
      LEGACY_MANIFEST_FILE,
    )

  it('moves to the folder of the Coreloom commands', async () => {
    await olderManifest()
    api.current = first
    const recorder = recordingIo()

    expect(await run({ yes: true }, recorder.io)).toBe(ExitCode.Ok)

    expect(await exists(LEGACY_MANIFEST_FILE)).toBe(false)
    expect(await readManifest(dir.path)).toMatchObject({ configId: 3, generationId: 1 })
    expect(recorder.output()).toContain(`${LEGACY_MANIFEST_FILE} is now ${MANIFEST_FILE}`)
  })

  it.each(['0.1.0', '0.5.9'])('stays where the CLI %s of a workflow reads it', async (version) => {
    await olderManifest()
    api.current = generation(1, [workflow(version)])
    const recorder = recordingIo()

    expect(await run({ yes: true }, recorder.io)).toBe(ExitCode.Ok)

    expect(await exists(MANIFEST_FILE)).toBe(false)
    expect(await readManifest(dir.path)).toMatchObject({ generationId: 1 })
    expect(recorder.output()).toContain(`${WORKFLOW} installs a CLI older than`)
  })

  it.each(['0.6.0', '0.10.0', '1.0.0'])('moves with the CLI %s in a workflow', async (version) => {
    await olderManifest()
    api.current = generation(1, [workflow(version)])
    await run({ yes: true })
    expect(await exists(MANIFEST_FILE)).toBe(true)
    expect(await exists(LEGACY_MANIFEST_FILE)).toBe(false)
  })

  it('stays for a workflow the owner wrote', async () => {
    await mkdir(join(dir.path, '.github/workflows'), { recursive: true })
    await writeFile(
      join(dir.path, '.github/workflows/mine.yml'),
      'npx @coreloom-uml/cli@0.5.0 check',
    )
    api.current = first
    await run({ yes: true })
    expect(await exists(MANIFEST_FILE)).toBe(false)
    expect(await exists(LEGACY_MANIFEST_FILE)).toBe(true)
  })

  it('is not written through a link that leaves the repository', async () => {
    const elsewhere = await tempDir()
    await symlink(elsewhere.path, join(dir.path, '.coreloom'))
    api.current = first
    await expect(run({ yes: true })).rejects.toThrow(/symbolic link/)
    expect(await exists(AGENTS)).toBe(false)
    await elsewhere.cleanup()
  })
})

describe('pull', () => {
  it('creates the files in an empty folder and writes the manifest', async () => {
    api.current = first
    const recorder = recordingIo()

    expect(await run({}, recorder.io)).toBe(ExitCode.Ok)

    expect(await read(AGENTS)).toBe(first.files[0]?.content)
    expect(await read(POINTER)).toBe(first.files[1]?.content)
    const manifest = await readManifest(dir.path)
    expect(manifest).toEqual({
      apiUrl: api.url,
      configId: 3,
      generationId: 1,
      revision: 1,
      files: [
        { path: AGENTS, blockHash: first.files[0]?.blockHash },
        { path: POINTER, blockHash: first.files[1]?.blockHash },
      ],
    })
    expect(JSON.stringify(manifest)).not.toContain(API_KEY)
    expect(api.requests[0]?.authorization).toBe(`Bearer ${API_KEY}`)
    expect(recorder.output()).toContain('Nested rules')
    expect(recorder.output()).toContain('tidy-tests: https://example.com/tidy-tests')
    // Only compatible skills with an https link are printed.
    expect(recorder.output()).not.toContain('not-a-link')
    expect(recorder.output()).not.toContain('loose-tests')
  })

  it('reads the configuration and the API URL from the manifest on the next pull', async () => {
    api.current = first
    await run()
    api.current = generation(2, [file(AGENTS, '# Conventions\n\n- Two'), first.files[1] as never])

    expect(await run({ config: undefined, apiUrl: undefined })).toBe(ExitCode.Ok)
    expect(await read(AGENTS)).toContain('- Two')
    expect(api.requests.at(-1)?.url).toBe('/agent-configs/3/generations/latest')
  })

  it('still pulls by project, and keeps a manifest written that way', async () => {
    api.current = first
    expect(await run({ config: undefined, project: '7' })).toBe(ExitCode.Ok)
    expect(await readManifest(dir.path)).toMatchObject({ projectId: 7 })
    api.current = generation(2, [file(AGENTS, '# Conventions\n\n- Two'), first.files[1] as never])

    expect(await run({ config: undefined })).toBe(ExitCode.Ok)
    expect(await read(AGENTS)).toContain('- Two')
    expect(api.requests.at(-1)?.url).toBe('/projects/7/agent-config/generations/latest')
    expect(await readManifest(dir.path)).not.toHaveProperty('configId')
  })

  describe('of conventions several projects share', () => {
    const SHARED = [
      { id: 7, name: 'Shop' },
      { id: 8, name: 'Blog' },
    ]
    const made = (id: number, agentConfigId: number) => ({
      ...generation(id, [file(AGENTS, `# Conventions ${id}`)]),
      agentConfigId,
      projectId: 7,
    })

    it('writes both ids, then asks by project, so it follows a change of conventions', async () => {
      api.current = made(1, 3)
      await run()
      expect(await readManifest(dir.path)).toMatchObject({ configId: 3, projectId: 7 })

      api.current = made(2, 4)
      const recorder = recordingIo()
      expect(await run({ config: undefined }, recorder.io)).toBe(ExitCode.Ok)
      expect(api.requests.at(-1)?.url).toBe('/projects/7/agent-config/generations/latest')
      expect(recorder.output()).toContain('of project 7 (configuration 4)')
      expect(await read(AGENTS)).toContain('# Conventions 2')
      expect(await readManifest(dir.path)).toMatchObject({ configId: 4, projectId: 7 })
    })

    it('asks which project a manifest without one is for, in a terminal', async () => {
      api.current = made(1, 3)
      await writeManifest(dir.path, { configId: 3, generationId: 0, revision: 0, files: [] })
      api.sharedBy = SHARED
      const recorder = recordingIo({ interactive: true, picks: ['7'] })

      expect(await run({ config: undefined }, recorder.io)).toBe(ExitCode.Ok)
      expect(recorder.questions[0]).toContain('[Shop | Blog]')
      expect(await readManifest(dir.path)).toMatchObject({ configId: 3, projectId: 7 })
    })

    // Written before its conventions were shared; its project left them since, and Blog took them.
    const older = (extra: object = {}) =>
      writeManifest(dir.path, { configId: 3, generationId: 1, revision: 1, files: [], ...extra })

    it('asks by the project of the generation an older manifest holds, never another', async () => {
      await older()
      api.madeFor = { 1: 7 }
      api.current = made(2, 4)
      expect(await run({ config: undefined, yes: true })).toBe(ExitCode.Ok)
      expect(api.requests.at(-1)?.url).toBe('/projects/7/agent-config/generations/latest')
      expect(await readManifest(dir.path)).toMatchObject({ configId: 4, projectId: 7 })
    })

    it('never writes the files of another project without asking', async () => {
      api.current = { ...made(2, 3), projectId: 8 }
      // The generation is gone; then the project is known, and --config still names the old ones.
      for (const prepare of [
        () => older().then(() => run({ config: undefined, yes: true })),
        () => older({ projectId: 7 }).then(() => run({ yes: true })),
      ]) {
        await expect(prepare()).rejects.toThrow(/pull --project 8 {2}Blog/)
        expect(await exists(AGENTS)).toBe(false)
      }
      const recorder = recordingIo({ interactive: true, picks: ['8'] })
      expect(await run({}, recorder.io)).toBe(ExitCode.Ok)
      expect(await readManifest(dir.path)).toMatchObject({ projectId: 8 })
    })

    it('stops with the commands to run when there is nobody to ask, or nothing picked', async () => {
      api.current = made(1, 3)
      api.sharedBy = SHARED
      const commands = /pull --project 7 {2}Shop[\s\S]*pull --project 8 {2}Blog/
      await expect(run()).rejects.toThrow(commands)
      await expect(run({}, recordingIo({ interactive: true }).io)).rejects.toThrow(commands)
      expect(await exists(AGENTS)).toBe(false)
    })
  })

  it('needs a configuration the first time, and only one way to name it', async () => {
    await expect(run({ config: undefined })).rejects.toThrow(/--config/)
    await expect(run({ project: '7' })).rejects.toThrow(/not both/)
  })

  it('keeps the content and the frontmatter of a file without markers and adds the block at its end', async () => {
    api.current = generation(1, [file(AGENTS, '# Conventions')])
    const own = '---\ntitle: Mine\n---\n\n# My rules\n\nKeep this.\n'
    await writeFile(join(dir.path, AGENTS), own)

    await expect(run()).rejects.toThrow(/--yes/)
    expect(await read(AGENTS)).toBe(own)

    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(AGENTS)).toBe(`${own}\n${api.current.files[0]?.content}`)
  })

  it('asks before adding a block to an existing file', async () => {
    api.current = generation(1, [file(AGENTS, '# Conventions')])
    await writeFile(join(dir.path, AGENTS), '# Mine\n')
    const recorder = recordingIo({ interactive: true, answers: [false] })

    expect(await run({}, recorder.io)).toBe(ExitCode.Ok)
    expect(recorder.questions).toHaveLength(1)
    expect(await read(AGENTS)).toBe('# Mine\n')
    expect((await readManifest(dir.path))?.files).toEqual([])
  })

  it('replaces a block the last pull wrote and leaves the rest of the file alone', async () => {
    api.current = first
    await run()
    const own = `# Before\n\n${await read(AGENTS)}\n## After\n`
    await writeFile(join(dir.path, AGENTS), own)
    const next = generation(2, [file(AGENTS, '# Conventions\n\n- Two'), first.files[1] as never])
    api.current = next

    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(AGENTS)).toBe(`# Before\n\n${next.files[0]?.content}\n## After\n`)
  })

  it('stops with code 2 on a block edited by hand with --yes, then overwrites it with --force', async () => {
    api.current = first
    await run()
    const edited = (await read(AGENTS)).replace('- One', '- Mine')
    await writeFile(join(dir.path, AGENTS), edited)
    const manifestBefore = await read(MANIFEST_FILE)
    const next = generation(2, [file(AGENTS, '# Conventions\n\n- Two'), file(POINTER, 'changed')])
    api.current = next
    const recorder = recordingIo()

    expect(await run({ yes: true }, recorder.io)).toBe(ExitCode.EditedBlockKept)
    expect(recorder.output()).toContain('- - Mine')
    expect(recorder.output()).toContain('+ - Two')
    expect(await read(AGENTS)).toBe(edited)
    expect(await read(POINTER)).toBe(first.files[1]?.content)
    expect(await read(MANIFEST_FILE)).toBe(manifestBefore)

    expect(await run({ yes: true, force: true })).toBe(ExitCode.Ok)
    expect(await read(AGENTS)).toBe(next.files[0]?.content)
  })

  it('keeps a declined hand edit, writes the rest and exits with code 2', async () => {
    api.current = first
    await run()
    const edited = (await read(AGENTS)).replace('- One', '- Mine')
    await writeFile(join(dir.path, AGENTS), edited)
    api.current = generation(2, [file(AGENTS, '- Two'), file(POINTER, 'changed')])
    const recorder = recordingIo({ interactive: true, answers: [false] })

    expect(await run({}, recorder.io)).toBe(ExitCode.EditedBlockKept)
    expect(await read(AGENTS)).toBe(edited)
    expect(await read(POINTER)).toContain('changed')
    const manifest = await readManifest(dir.path)
    expect(manifest?.files.find((entry) => entry.path === AGENTS)?.blockHash).toBe(
      first.files[0]?.blockHash,
    )
  })

  it('removes the block of a file that left the generation, and the file once empty', async () => {
    api.current = generation(1, [file(AGENTS, 'a'), file(POINTER, 'p'), file('KEEP.md', 'k')])
    await run()
    await writeFile(join(dir.path, 'KEEP.md'), `# Mine\n\n${await read('KEEP.md')}`)
    api.current = generation(2, [file(AGENTS, 'a')])

    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await exists(POINTER)).toBe(false)
    expect(await read('KEEP.md')).toBe('# Mine\n')
    expect((await readManifest(dir.path))?.files.map((entry) => entry.path)).toEqual([AGENTS])
  })

  it.each([
    ['../x.md', /leaves the repository/],
    ['/etc/x.md', /absolute/],
    ['docs/../x.md', /leaves the repository/],
    ['./x.md', /not normalized/],
    ['docs\\x.md', /backslashes/],
  ])('refuses the path %s and writes nothing', async (path, reason) => {
    api.current = generation(1, [file(AGENTS, 'a'), file(path, 'x')])

    const error = await run({ yes: true }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(CliError)
    expect((error as CliError).message).toMatch(reason)
    expect(await exists(AGENTS)).toBe(false)
    expect(await exists(MANIFEST_FILE)).toBe(false)
  })

  it('refuses a path through a symbolic link', async () => {
    const outside = await tempDir()
    try {
      await symlink(outside.path, join(dir.path, 'docs'))
      api.current = first
      await expect(run({ yes: true })).rejects.toThrow(/symbolic link/)
      expect(await exists(AGENTS)).toBe(false)
      expect(await exists(AGENTS)).toBe(false)
    } finally {
      await outside.cleanup()
    }
  })

  it('writes nothing with --dry-run and shows the diffs', async () => {
    api.current = first
    await mkdir(join(dir.path, 'docs'))
    const recorder = recordingIo()

    expect(await run({ dryRun: true }, recorder.io)).toBe(ExitCode.Ok)
    expect(await exists(AGENTS)).toBe(false)
    expect(await exists(MANIFEST_FILE)).toBe(false)
    expect(recorder.output()).toContain('+ - One')
    expect(recorder.output()).toContain('Dry run: nothing written.')
  })

  it('refuses a file whose markers are unbalanced', async () => {
    api.current = generation(1, [file(AGENTS, 'a')])
    await writeFile(join(dir.path, AGENTS), '<!-- coreloom-uml:begin -->\nno end\n')
    await expect(run({ yes: true })).rejects.toThrow(/Unbalanced/)
  })

  it('explains a refused key, a missing configuration and a redirect', async () => {
    api.current = first
    await expect(
      run({ env: { CORELOOM_UML_API_KEY: 'clu_wrong', XDG_CONFIG_HOME: dir.path } }),
    ).rejects.toThrow(/refused/)
    await expect(run({ config: '8' })).rejects.toThrow(/Not found \(configuration 8\)/)
    await expect(run({ config: 'abc' })).rejects.toThrow(/Invalid configuration id/)
    await expect(run({ config: undefined, project: 'abc' })).rejects.toThrow(/Invalid project id/)

    api.status = 302
    await expect(run()).rejects.toThrow(/redirect/)
    expect(api.requests.every((request) => !request.url.includes('elsewhere'))).toBe(true)
  })

  it('needs an API key', async () => {
    await expect(run({ env: { XDG_CONFIG_HOME: dir.path } })).rejects.toThrow(/No API key/)
  })

  it('needs an API URL', async () => {
    await expect(run({ apiUrl: undefined })).rejects.toThrow(/--api-url/)
  })
})

describe('pull, held skills', () => {
  const skill = (slug: string) => ({
    slug,
    name: slug,
    repository: 'acme/skills',
    commit: 'a'.repeat(40),
    license: 'MIT',
    files: [{ path: 'SKILL.md', executable: false, content: `---\nname: ${slug}\n---\n` }],
  })

  it('installs the approved copy of each held skill for the targets, and reports one not served', async () => {
    const compatible = [
      { id: 'tidy-tests', name: 'tidy-tests', url: 'https://example.com/tidy-tests' },
    ]
    api.current = {
      ...first,
      skills: { ...first.skills, compatible, held: ['tidy-tests', 'gone'] },
    }
    api.copies['tidy-tests'] = skill('tidy-tests')
    const recorder = recordingIo()

    expect(await run({}, recorder.io)).toBe(ExitCode.Error)

    expect(await read('.claude/skills/tidy-tests/SKILL.md')).toBe('---\nname: tidy-tests\n---\n')
    expect(await exists('.agents/skills/tidy-tests')).toBe(false)
    expect(recorder.output()).toContain('gone not installed')
    // A held skill is installed, not listed again as a link.
    expect(recorder.output()).not.toContain('tidy-tests: https://example.com/tidy-tests')
  })

  it('installs the copy the generation recorded, and none for a skill it recorded no copy of', async () => {
    api.current = {
      ...first,
      skills: {
        ...first.skills,
        held: ['tidy-tests', 'gone'],
        copies: [{ slug: 'tidy-tests', versionId: 7 }],
      },
    }
    api.copies['tidy-tests'] = skill('tidy-tests')
    api.copies.gone = skill('gone')
    const recorder = recordingIo()

    expect(await run({}, recorder.io)).toBe(ExitCode.Error)

    expect(await read('.claude/skills/tidy-tests/SKILL.md')).toBe('---\nname: tidy-tests\n---\n')
    expect(await exists('.claude/skills/gone')).toBe(false)
    expect(recorder.output()).toContain('gone not installed: it had no approved copy')
    const urls = api.requests.map((request) => request.url)
    expect(urls).toContain('/skills/tidy-tests/copy?version=7')
    expect(urls.some((url) => url?.startsWith('/skills/gone'))).toBe(false)
  })

  it('writes no skill with --dry-run', async () => {
    api.current = { ...first, skills: { ...first.skills, held: ['tidy-tests'] } }
    api.copies['tidy-tests'] = skill('tidy-tests')

    expect(await run({ dryRun: true })).toBe(ExitCode.Ok)
    expect(await exists('.claude/skills/tidy-tests')).toBe(false)
  })
})

describe('pull, settings files', () => {
  const SETTINGS = '.claude/settings.json'
  const TOML = '.codex/config.toml'
  const json = (value: unknown) => settingsFile(SETTINGS, JSON.stringify(value, null, 2))
  const toml = (body: string) => settingsFile(TOML, wrapManagedBlock(body, HASH_MARKERS))
  const hook = (command: string) => ({ hooks: [{ type: 'command', command }] })
  const readJson = async () => JSON.parse(await read(SETTINGS))

  const one = generation(1, [
    json({
      permissions: { allow: ['Bash(pnpm lint)'], deny: ['Read(./.env)'] },
      hooks: { Stop: [hook('pnpm lint')] },
    }),
  ])
  const two = generation(2, [
    json({
      permissions: { allow: ['Bash(pnpm test)'], deny: ['Read(./.env)'] },
      hooks: { Stop: [hook('pnpm test')] },
    }),
  ])

  it('asks before writing settings, then creates the file and records what it wrote', async () => {
    api.current = one
    await expect(run()).rejects.toThrow(/--yes/)
    expect(await exists(SETTINGS)).toBe(false)

    const recorder = recordingIo({ interactive: true, answers: [true] })
    expect(await run({}, recorder.io)).toBe(ExitCode.Ok)
    expect(recorder.questions).toEqual([expect.stringContaining('write these settings?')])
    expect(recorder.output()).toContain('+       "Bash(pnpm lint)"')
    expect(await read(SETTINGS)).toBe(one.files[0]?.content)
    expect((await readManifest(dir.path))?.files).toEqual([
      {
        path: SETTINGS,
        blockHash: one.files[0]?.blockHash,
        content: one.files[0]?.content.trimEnd(),
      },
    ])
  })

  it('merges into the owner’s settings, and replaces only the entries it wrote', async () => {
    await mkdir(join(dir.path, '.claude'))
    const own = {
      model: 'mine',
      permissions: { allow: ['Bash(ls)'], ask: ['Bash(git push *)'] },
      hooks: { Stop: [hook('say done')], PreToolUse: [] },
    }
    await writeFile(join(dir.path, SETTINGS), JSON.stringify(own))
    api.current = one
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await readJson()).toEqual({
      model: 'mine',
      permissions: {
        allow: ['Bash(ls)', 'Bash(pnpm lint)'],
        ask: ['Bash(git push *)'],
        deny: ['Read(./.env)'],
      },
      hooks: { Stop: [hook('say done'), hook('pnpm lint')], PreToolUse: [] },
    })

    api.current = two
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await readJson()).toEqual({
      model: 'mine',
      permissions: {
        allow: ['Bash(ls)', 'Bash(pnpm test)'],
        ask: ['Bash(git push *)'],
        deny: ['Read(./.env)'],
      },
      hooks: { Stop: [hook('say done'), hook('pnpm test')], PreToolUse: [] },
    })

    // Pulling the same generation again changes nothing, and asks nothing.
    const before = await read(SETTINGS)
    expect(await run()).toBe(ExitCode.Ok)
    expect(await read(SETTINGS)).toBe(before)
  })

  it('stops with code 2 when an entry it wrote was removed by hand, and restores it with --force', async () => {
    api.current = one
    await run({ yes: true })
    const edited = JSON.stringify({ permissions: { allow: ['Bash(pnpm lint)'], deny: [] } })
    await writeFile(join(dir.path, SETTINGS), edited)
    api.current = two

    expect(await run({ yes: true })).toBe(ExitCode.EditedBlockKept)
    expect(await read(SETTINGS)).toBe(edited)

    expect(await run({ yes: true, force: true })).toBe(ExitCode.Ok)
    expect(await read(SETTINGS)).toBe(two.files[0]?.content)
  })

  it('takes its entries out when the file leaves the generation, and deletes a file left empty', async () => {
    api.current = one
    await run({ yes: true })
    const mine = { ...(await readJson()), model: 'mine' }
    await writeFile(join(dir.path, SETTINGS), JSON.stringify(mine))
    api.current = generation(2, [file(AGENTS, 'a')])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await readJson()).toEqual({ model: 'mine' })

    api.current = one
    await writeFile(join(dir.path, SETTINGS), '')
    await run({ yes: true })
    api.current = generation(2, [file(AGENTS, 'a')])
    await run({ yes: true })
    expect(await exists(SETTINGS)).toBe(false)
  })

  it('refuses settings it cannot read as JSON, and a path through a symbolic link', async () => {
    api.current = one
    await mkdir(join(dir.path, '.claude'))
    await writeFile(join(dir.path, SETTINGS), '{ // mine\n}')
    await expect(run({ yes: true })).rejects.toThrow(/not a JSON object/)
    expect(await read(SETTINGS)).toBe('{ // mine\n}')

    await mkdir(join(dir.path, 'real'))
    await symlink(join(dir.path, 'real'), join(dir.path, '.codex'))
    api.current = generation(1, [toml('sandbox_mode = "read-only"')])
    await expect(run({ yes: true })).rejects.toThrow(/symbolic link/)
    expect(await exists(AGENTS)).toBe(false)
  })

  it('puts the TOML block before the owner’s tables and replaces it on the next pull', async () => {
    await mkdir(join(dir.path, '.codex'))
    const own = 'model = "mine"\n\n[profiles.fast]\nsandbox_mode = "danger-full-access"\n'
    await writeFile(join(dir.path, TOML), own)
    api.current = generation(1, [toml('sandbox_mode = "read-only"')])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(TOML)).toBe(`${api.current.files[0]?.content}\n${own}`)

    api.current = generation(2, [toml('sandbox_mode = "workspace-write"')])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(TOML)).toBe(`${api.current.files[0]?.content}\n${own}`)
  })

  it('writes a .cjs configuration in `//` markers, keeps what follows the block, and asks first', async () => {
    const CONFIG = '.dependency-cruiser.cjs'
    const config = (rules: string) =>
      settingsFile(CONFIG, wrapManagedBlock(`module.exports = ${rules}`, SLASH_MARKERS))
    api.current = generation(1, [config('{ forbidden: [1] }')])
    await expect(run()).rejects.toThrow(/--yes/)
    expect(await exists(CONFIG)).toBe(false)
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(CONFIG)).toBe(api.current.files[0]?.content)

    const mine = 'module.exports.forbidden.push(2)\n'
    await writeFile(join(dir.path, CONFIG), `${await read(CONFIG)}${mine}`)
    api.current = generation(2, [config('{ forbidden: [3] }')])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(CONFIG)).toBe(`${api.current.files[0]?.content}${mine}`)

    await writeFile(join(dir.path, CONFIG), api.current.files[0]?.content ?? '')
    api.current = generation(3, [file(AGENTS, 'a')])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await exists(CONFIG)).toBe(false)
  })

  it('writes Codex rules in `#` markers at the end of the file, and asks first', async () => {
    const RULES = '.codex/rules/coreloom-uml.rules'
    const rules = (decision: string) =>
      settingsFile(
        RULES,
        wrapManagedBlock(
          `prefix_rule(pattern = ["rm", "-rf"], decision = "${decision}")`,
          HASH_MARKERS,
        ),
      )
    api.current = generation(1, [rules('forbidden')])
    await expect(run()).rejects.toThrow(/--yes/)
    expect(await exists(RULES)).toBe(false)

    const recorder = recordingIo({ interactive: true, answers: [true] })
    expect(await run({}, recorder.io)).toBe(ExitCode.Ok)
    expect(recorder.questions).toEqual([expect.stringContaining('write these settings?')])
    expect(await read(RULES)).toBe(api.current.files[0]?.content)

    const mine = 'prefix_rule(pattern = ["gh"], decision = "prompt")\n'
    await writeFile(join(dir.path, RULES), `${mine}\n${await read(RULES)}`)
    api.current = generation(2, [rules('prompt')])
    await expect(run()).rejects.toThrow(/--yes/)
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(RULES)).toBe(`${mine}\n${api.current.files[0]?.content}`)

    api.current = generation(3, [file(AGENTS, 'a')])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(RULES)).toBe(mine)
  })

  it.skipIf(process.platform === 'win32')(
    'writes a Git hook after its #! line, makes it executable, keeps the owner’s lines, and asks first',
    async () => {
      const HOOK = '.githooks/pre-commit'
      const hook = (command: string) =>
        settingsFile(HOOK, wrapManagedBlock(`${command} || exit 1`, HASH_MARKERS))
      const mode = async () => (await stat(join(dir.path, HOOK))).mode & 0o777
      api.current = generation(1, [hook('pnpm lint')])
      await expect(run()).rejects.toThrow(/--yes/)
      expect(await exists(HOOK)).toBe(false)

      const recorder = recordingIo({ interactive: true, answers: [true] })
      expect(await run({}, recorder.io)).toBe(ExitCode.Ok)
      expect(recorder.questions).toEqual([expect.stringContaining('write this hook?')])
      expect(await read(HOOK)).toBe(`#!/bin/sh\n${api.current.files[0]?.content}`)
      expect((await mode()) & 0o111).toBe(0o111)
      // Git config is never touched: the command is only printed, with the recommendations.
      expect(await exists('.git')).toBe(false)

      const mine = 'echo mine\n'
      await writeFile(join(dir.path, HOOK), `${await read(HOOK)}${mine}`)
      api.current = generation(2, [hook('pnpm test')])
      expect(await run({ yes: true })).toBe(ExitCode.Ok)
      expect(await read(HOOK)).toBe(`#!/bin/sh\n${api.current.files[0]?.content}${mine}`)

      // The block leaves: the owner's lines stay, and a file left with its #! line alone goes.
      api.current = generation(3, [file(AGENTS, 'a')])
      expect(await run({ yes: true })).toBe(ExitCode.Ok)
      expect(await read(HOOK)).toBe(`#!/bin/sh\n${mine}`)
      api.current = generation(4, [hook('pnpm lint')])
      await writeFile(join(dir.path, HOOK), '#!/bin/sh\n')
      expect(await run({ yes: true })).toBe(ExitCode.Ok)
      api.current = generation(5, [file(AGENTS, 'a')])
      expect(await run({ yes: true })).toBe(ExitCode.Ok)
      expect(await exists(HOOK)).toBe(false)
    },
  )

  it.skipIf(process.platform === 'win32')(
    'adds its block to a shell hook that is not executable yet, and refuses one in another language',
    async () => {
      const HOOK = '.githooks/commit-msg'
      api.current = generation(1, [settingsFile(HOOK, wrapManagedBlock('exit 0', HASH_MARKERS))])
      await mkdir(join(dir.path, '.githooks'))
      await writeFile(join(dir.path, HOOK), '#!/usr/bin/env bash\necho mine\n', { mode: 0o640 })
      expect(await run({ yes: true })).toBe(ExitCode.Ok)
      expect(await read(HOOK)).toBe(
        `#!/usr/bin/env bash\necho mine\n\n${api.current.files[0]?.content}`,
      )
      expect((await stat(join(dir.path, HOOK))).mode & 0o777).toBe(0o751)

      await writeFile(join(dir.path, HOOK), '#!/usr/bin/env node\nprocess.exit(0)\n')
      await expect(run({ yes: true })).rejects.toThrow(/not a shell script/)

      await symlink(join(dir.path, 'elsewhere'), join(dir.path, '.githooks', 'pre-commit'))
      api.current = generation(2, [
        settingsFile('.githooks/pre-commit', wrapManagedBlock('exit 0', HASH_MARKERS)),
      ])
      await expect(run({ yes: true })).rejects.toThrow(/symbolic link/)
      expect(await exists(AGENTS)).toBe(false)
      expect(await exists('elsewhere')).toBe(false)
    },
  )

  it('writes a workflow in `#` markers, keeps the steps after the block, and asks first', async () => {
    const WORKFLOW = '.github/workflows/agent-conventions.yml'
    const workflow = (command: string) =>
      settingsFile(
        WORKFLOW,
        wrapManagedBlock(`jobs:\n  a:\n    steps:\n      - run: '${command}'`, HASH_MARKERS),
      )
    api.current = generation(1, [workflow('pnpm lint')])
    await expect(run()).rejects.toThrow(/--yes/)
    const recorder = recordingIo({ interactive: true, answers: [true] })
    expect(await run({}, recorder.io)).toBe(ExitCode.Ok)
    expect(recorder.questions).toEqual([expect.stringContaining('write this workflow?')])
    expect(await read(WORKFLOW)).toBe(api.current.files[0]?.content)

    const mine = '      - run: echo mine\n'
    await writeFile(join(dir.path, WORKFLOW), `${await read(WORKFLOW)}${mine}`)
    api.current = generation(2, [workflow('pnpm test')])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(WORKFLOW)).toBe(`${api.current.files[0]?.content}${mine}`)

    // A second document root would make the file invalid: never appended to a workflow.
    await writeFile(join(dir.path, WORKFLOW), 'name: Mine\n')
    await expect(run({ yes: true })).rejects.toThrow(/without a managed block/)
    expect(await read(WORKFLOW)).toBe('name: Mine\n')
  })

  it('writes the development container: a script in `#` markers, asked for, under the owner’s own hosts', async () => {
    const SCRIPT = '.devcontainer/init-firewall.sh'
    const DEVCONTAINER = '.devcontainer/devcontainer.json'
    const script = (domains: string) =>
      settingsFile(SCRIPT, wrapManagedBlock(`ALLOWED_DOMAINS="${domains}"`, HASH_MARKERS))
    const devcontainer = (image: string) =>
      settingsFile(DEVCONTAINER, JSON.stringify({ image, runArgs: ['--cap-add=NET_ADMIN'] }))
    api.current = generation(1, [devcontainer('node:1'), script('registry.npmjs.org')])
    await expect(run()).rejects.toThrow(/--yes/)
    expect(await exists(SCRIPT)).toBe(false)

    const recorder = recordingIo({ interactive: true, answers: [true, true] })
    expect(await run({}, recorder.io)).toBe(ExitCode.Ok)
    expect(recorder.questions).toEqual([
      expect.stringContaining('write these settings?'),
      expect.stringContaining('write this script? It is code'),
    ])
    expect(await read(SCRIPT)).toBe(api.current.files[1]?.content)

    const mine = 'EXTRA_ALLOWED_DOMAINS="uml.example.com"\n'
    await writeFile(join(dir.path, SCRIPT), `${mine}${await read(SCRIPT)}`)
    await writeFile(
      join(dir.path, DEVCONTAINER),
      JSON.stringify({
        ...JSON.parse(await read(DEVCONTAINER)),
        name: 'Mine',
        runArgs: ['--init', '--cap-add=NET_ADMIN'],
      }),
    )
    api.current = generation(2, [
      devcontainer('node:2'),
      script('registry.npmjs.org api.openai.com'),
    ])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(SCRIPT)).toBe(`${mine}${api.current.files[1]?.content}`)
    expect(JSON.parse(await read(DEVCONTAINER))).toEqual({
      name: 'Mine',
      image: 'node:2',
      runArgs: ['--init', '--cap-add=NET_ADMIN'],
    })

    await writeFile(join(dir.path, SCRIPT), `${mine}${script('example.com').content}`)
    api.current = generation(3, [devcontainer('node:2'), script('registry.npmjs.org')])
    expect(await run({ yes: true })).toBe(ExitCode.EditedBlockKept)
    expect(await read(SCRIPT)).toContain('ALLOWED_DOMAINS="example.com"')

    api.current = generation(4, [file(AGENTS, 'a')])
    expect(await run({ yes: true, force: true })).toBe(ExitCode.Ok)
    expect(await read(SCRIPT)).toBe(mine)
    expect(JSON.parse(await read(DEVCONTAINER))).toEqual({ name: 'Mine', runArgs: ['--init'] })
  })

  it('refuses a TOML file that already sets a managed key', async () => {
    await mkdir(join(dir.path, '.codex'))
    await writeFile(join(dir.path, TOML), 'sandbox_mode = "danger-full-access"\n')
    api.current = generation(1, [toml('sandbox_mode = "read-only"')])
    await expect(run({ yes: true })).rejects.toThrow(/already sets sandbox_mode/)
  })
})

describe('pull, role files', () => {
  const MARKDOWN_ROLE = '.agents/roles/reviewer.md'
  const CODEX_ROLE = '.codex/agents/reviewer.toml'
  const markdownRole = (mission: string) =>
    roleFile(
      MARKDOWN_ROLE,
      `---\nname: reviewer\ntools: Read, Grep\n---\n\nRead and follow AGENTS.md.\n\n## Mission\n\n${mission}`,
    )
  const codex = (mission: string) =>
    roleFile(
      CODEX_ROLE,
      `name = "reviewer"\nsandbox_mode = "read-only"\ndeveloper_instructions = """\n${mission}\n"""`,
    )

  it('creates a role file whole, then replaces it whole instead of adding a second copy', async () => {
    api.current = generation(1, [file(AGENTS, 'a'), markdownRole('Review.'), codex('Review.')])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(MARKDOWN_ROLE)).toBe(api.current.files[1]?.content)
    expect(await read(CODEX_ROLE)).toBe(api.current.files[2]?.content)
    expect((await readManifest(dir.path))?.files).toContainEqual({
      path: MARKDOWN_ROLE,
      blockHash: api.current.files[1]?.blockHash,
      kind: 'role',
    })

    // The same generation again: nothing to write, and no TOML key counted twice.
    const same = recordingIo()
    expect(await run({ yes: true }, same.io)).toBe(ExitCode.Ok)
    expect(same.output()).toMatch(/up to date\s+\.agents\/roles\/reviewer\.md/)
    expect(same.output()).toMatch(/up to date\s+\.codex\/agents\/reviewer\.toml/)

    api.current = generation(2, [
      file(AGENTS, 'a'),
      markdownRole('Review twice.'),
      codex('Review twice.'),
    ])
    const next = recordingIo()
    expect(await run({ yes: true }, next.io)).toBe(ExitCode.Ok)
    expect(next.output()).toMatch(/update file\s+\.agents\/roles\/reviewer\.md/)
    expect(await read(MARKDOWN_ROLE)).toBe(api.current.files[1]?.content)
    expect(await read(CODEX_ROLE)).toBe(api.current.files[2]?.content)
  })

  it('asks before writing a Codex role, which sets the sandbox, but not a Markdown one', async () => {
    api.current = generation(1, [markdownRole('Review.'), codex('Review.')])
    const recorder = recordingIo({ interactive: true, answers: [false] })
    expect(await run({}, recorder.io)).toBe(ExitCode.Ok)
    expect(recorder.questions).toEqual([
      `${CODEX_ROLE}: write these settings? They decide what the assistant may run.`,
    ])
    expect(await exists(MARKDOWN_ROLE)).toBe(true)
    expect(await exists(CODEX_ROLE)).toBe(false)
    expect((await readManifest(dir.path))?.files.map((entry) => entry.path)).toEqual([
      MARKDOWN_ROLE,
    ])
  })

  it('deletes a role file once the role is gone', async () => {
    api.current = generation(1, [file(AGENTS, 'a'), markdownRole('Review.')])
    await run({ yes: true })
    api.current = generation(2, [file(AGENTS, 'a')])
    const recorder = recordingIo()

    expect(await run({ yes: true }, recorder.io)).toBe(ExitCode.Ok)

    expect(recorder.output()).toMatch(/delete\s+\.agents\/roles\/reviewer\.md/)
    expect(await exists(MARKDOWN_ROLE)).toBe(false)
    expect((await readManifest(dir.path))?.files.map((entry) => entry.path)).toEqual([AGENTS])
  })

  it("installs a workflow's skill whole, keeps it, then deletes it with the workflow", async () => {
    const SKILL = '.agents/skills/workflow-feature/SKILL.md'
    const skill = roleFile(SKILL, '---\nname: "workflow-feature"\n---\n\n# Feature\n\n## 1. Code')
    api.current = generation(1, [file(AGENTS, 'a'), skill])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(SKILL)).toBe(skill.content)

    const same = recordingIo()
    expect(await run({ yes: true }, same.io)).toBe(ExitCode.Ok)
    expect(same.output()).toMatch(/up to date\s+\.agents\/skills\/workflow-feature\/SKILL\.md/)
    expect(await read(SKILL)).toBe(skill.content)

    api.current = generation(2, [file(AGENTS, 'a')])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await exists(SKILL)).toBe(false)
  })

  it('treats a role file edited by hand like an edited block, on update and on delete', async () => {
    api.current = generation(1, [markdownRole('Review.')])
    await run({ yes: true })
    const mine = `${api.current.files[0]?.content}\nMy note.\n`
    await writeFile(join(dir.path, MARKDOWN_ROLE), mine)

    api.current = generation(2, [markdownRole('Review twice.')])
    expect(await run({ yes: true })).toBe(ExitCode.EditedBlockKept)
    expect(await read(MARKDOWN_ROLE)).toBe(mine)

    const declined = recordingIo({ interactive: true, answers: [false] })
    expect(await run({}, declined.io)).toBe(ExitCode.EditedBlockKept)
    expect(declined.questions[0]).toContain('replace the whole file?')
    expect(await read(MARKDOWN_ROLE)).toBe(mine)

    api.current = generation(3, [])
    const removal = recordingIo({ interactive: true, answers: [false] })
    expect(await run({}, removal.io)).toBe(ExitCode.EditedBlockKept)
    expect(removal.questions).toEqual([
      `${MARKDOWN_ROLE}: delete this file? It was edited by hand.`,
    ])
    expect(await read(MARKDOWN_ROLE)).toBe(mine)

    expect(await run({ yes: true, force: true })).toBe(ExitCode.Ok)
    expect(await exists(MARKDOWN_ROLE)).toBe(false)
  })

  it('asks before replacing a file of that name it did not write', async () => {
    await mkdir(join(dir.path, '.agents/roles'), { recursive: true })
    await writeFile(join(dir.path, MARKDOWN_ROLE), '# My own reviewer\n')
    api.current = generation(1, [markdownRole('Review.')])

    expect(await run({ yes: true })).toBe(ExitCode.EditedBlockKept)
    expect(await read(MARKDOWN_ROLE)).toBe('# My own reviewer\n')

    const recorder = recordingIo({ interactive: true, answers: [true] })
    expect(await run({}, recorder.io)).toBe(ExitCode.Ok)
    expect(recorder.questions[0]).toContain('not written by coreloom-uml')
    expect(await read(MARKDOWN_ROLE)).toBe(api.current.files[0]?.content)
  })

  it('takes over a role pulled before the manifest recorded its kind', async () => {
    const role = markdownRole('Review.')
    await mkdir(join(dir.path, '.agents/roles'), { recursive: true })
    await writeFile(join(dir.path, MARKDOWN_ROLE), role.content)
    await writeManifest(dir.path, {
      apiUrl: api.url,
      configId: 3,
      generationId: 1,
      revision: 1,
      files: [{ path: MARKDOWN_ROLE, blockHash: role.blockHash }],
    })

    api.current = generation(2, [markdownRole('Review twice.')])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await read(MARKDOWN_ROLE)).toBe(api.current.files[0]?.content)

    await writeManifest(dir.path, {
      apiUrl: api.url,
      configId: 3,
      generationId: 2,
      revision: 2,
      files: [{ path: MARKDOWN_ROLE, blockHash: api.current.files[0]?.blockHash ?? '' }],
    })
    api.current = generation(3, [])
    expect(await run({ yes: true })).toBe(ExitCode.Ok)
    expect(await exists(MARKDOWN_ROLE)).toBe(false)
  })
})
