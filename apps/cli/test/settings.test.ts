import { readFile, stat } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setKey } from '../src/set-key.ts'
import {
  normalizeApiUrl,
  removeInstance,
  resolveApiKey,
  resolveApiUrl,
  storeInstance,
  userConfigPath,
} from '../src/settings.ts'
import { recordingIo, tempDir } from './fixtures.ts'

let dir: Awaited<ReturnType<typeof tempDir>>

beforeEach(async () => {
  dir = await tempDir()
})

afterEach(async () => {
  await dir.cleanup()
})

describe('config set-key', () => {
  it('stores the key read on standard input, readable by its owner only', async () => {
    const env = { XDG_CONFIG_HOME: dir.path }
    await setKey({ io: recordingIo({ stdin: 'clu_abc\n' }).io, env })

    const path = userConfigPath(env)
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ apiKey: 'clu_abc' })
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect(await resolveApiKey(env)).toBe('clu_abc')
    expect(await resolveApiKey({ ...env, CORELOOM_UML_API_KEY: 'clu_env' })).toBe('clu_env')
  })

  it('refuses something that is not an API key', async () => {
    const env = { XDG_CONFIG_HOME: dir.path }
    await expect(setKey({ io: recordingIo({ stdin: 'sk-123' }).io, env })).rejects.toThrow(/clu_/)
    await expect(setKey({ io: recordingIo({ stdin: '' }).io, env })).rejects.toThrow(/No key/)
  })
})

describe('API URL', () => {
  it('takes the flag, then the environment, then the manifest, then the default instance', async () => {
    const env = { CORELOOM_UML_API_URL: 'https://env.test' }
    expect(await resolveApiUrl('https://flag.test/', 'https://manifest.test', env)).toBe(
      'https://flag.test',
    )
    expect(await resolveApiUrl(undefined, 'https://manifest.test', env)).toBe('https://env.test')
    expect(await resolveApiUrl(undefined, 'https://manifest.test/api/', {})).toBe(
      'https://manifest.test/api',
    )
    const home = { XDG_CONFIG_HOME: dir.path }
    await expect(resolveApiUrl(undefined, undefined, home)).rejects.toThrow(/coreloom-uml login/)
    await storeInstance('https://default.test', 'clu_default', home)
    expect(await resolveApiUrl(undefined, undefined, home)).toBe('https://default.test')
  })

  it('sends each instance its own key, and the set-key one to the others', async () => {
    const env = { XDG_CONFIG_HOME: dir.path }
    await setKey({ io: recordingIo({ stdin: 'clu_any' }).io, env })
    await storeInstance('https://a.test', 'clu_a', env)
    await storeInstance('https://b.test', 'clu_b', env)
    expect(await resolveApiKey(env, 'https://a.test')).toBe('clu_a')
    expect(await resolveApiKey(env, 'https://b.test')).toBe('clu_b')
    expect(await resolveApiKey(env, 'https://c.test')).toBe('clu_any')
    expect(await resolveApiUrl(undefined, undefined, env)).toBe('https://b.test')

    expect(await removeInstance('https://b.test', env)).toBe(true)
    expect(await resolveApiKey(env, 'https://b.test')).toBe('clu_any')
    expect(await resolveApiUrl(undefined, undefined, env)).toBe('https://a.test')
    expect((await stat(userConfigPath(env))).mode & 0o777).toBe(0o600)
  })

  it('refuses other schemes and credentials', () => {
    expect(() => normalizeApiUrl('ftp://x.test')).toThrow(/http/)
    expect(() => normalizeApiUrl('https://u:p@x.test')).toThrow(/credentials/)
    expect(() => normalizeApiUrl('nope')).toThrow(/Invalid/)
  })
})
