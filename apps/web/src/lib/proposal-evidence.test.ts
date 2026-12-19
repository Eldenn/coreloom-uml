import { describe, expect, it } from 'vitest'

import { evidenceHref, shortSha } from '@/lib/proposal-evidence'

const follow = { repositoryUrl: 'https://github.com/acme/shop' }
const sha = 'abcdef1234567'
/** A coding agent's proposal at `commitSha`. */
const agent = (commitSha: string | null = sha) => ({
  origin: 'agent' as const,
  codeMapRepositoryUrl: null,
  commitSha,
})
/** A code map's proposal, its map in `codeMapRepositoryUrl`. */
const code = (codeMapRepositoryUrl: string | null, commitSha: string | null = sha) => ({
  origin: 'code' as const,
  codeMapRepositoryUrl,
  commitSha,
})

describe('shortSha', () => {
  it('cuts a commit to seven characters and refuses what is not one', () => {
    expect(shortSha('0123456789abcdef')).toBe('0123456')
    expect(shortSha('main')).toBeNull()
    expect(shortSha(null)).toBeNull()
  })
})

describe('evidenceHref', () => {
  it('opens an agent’s evidence at the commit in the repository the project follows', () => {
    expect(evidenceHref({ path: 'src/orders/service.ts', line: 42 }, agent(), follow)).toBe(
      'https://github.com/acme/shop/blob/abcdef1234567/src/orders/service.ts#L42',
    )
    expect(evidenceHref({ path: 'README.md' }, agent(), follow)).toBe(
      'https://github.com/acme/shop/blob/abcdef1234567/README.md',
    )
  })

  it('opens a code map’s evidence in the map’s repository, not the followed one', () => {
    const map = code('https://github.com/acme/billing')
    expect(evidenceHref({ path: 'src/pay.ts', line: 3 }, map, follow)).toBe(
      'https://github.com/acme/billing/blob/abcdef1234567/src/pay.ts#L3',
    )
    // A project that follows no repository still links a pushed map's evidence.
    expect(evidenceHref({ path: 'src/pay.ts' }, map, null)).toBe(
      'https://github.com/acme/billing/blob/abcdef1234567/src/pay.ts',
    )
  })

  it('links no code map evidence once the map is gone or when it is not on GitHub', () => {
    expect(evidenceHref({ path: 'a.ts' }, code(null), follow)).toBeNull()
    expect(evidenceHref({ path: 'a.ts' }, code('https://gitlab.com/acme/shop'), follow)).toBeNull()
    expect(
      evidenceHref({ path: 'a.ts' }, code('https://github.com/acme/shop', null), follow),
    ).toBeNull()
  })

  it('links nothing without a followed repository or a commit', () => {
    expect(evidenceHref({ path: 'a.ts' }, agent(), null)).toBeNull()
    expect(evidenceHref({ path: 'a.ts' }, agent(), undefined)).toBeNull()
    expect(evidenceHref({ path: 'a.ts' }, agent(null), follow)).toBeNull()
    expect(evidenceHref({ path: 'a.ts' }, agent('main'), follow)).toBeNull()
  })

  it('never takes an agent’s repository from its proposal, only from the follow', () => {
    const sent = { ...agent(), codeMapRepositoryUrl: 'https://github.com/evil/repo' }
    expect(evidenceHref({ path: 'a.ts' }, sent, follow)).toBe(
      'https://github.com/acme/shop/blob/abcdef1234567/a.ts',
    )
    expect(evidenceHref({ path: 'a.ts' }, sent, null)).toBeNull()
  })

  it('never takes its host from the evidence: only a github.com repository is linked', () => {
    expect(
      evidenceHref({ path: 'a.ts' }, agent(), { repositoryUrl: 'https://evil.test/a/b' }),
    ).toBeNull()
    expect(
      evidenceHref({ path: 'a.ts' }, agent(), {
        repositoryUrl: 'javascript:alert(1)//github.com/a/b',
      }),
    ).toBeNull()
    expect(
      evidenceHref({ path: 'a.ts' }, code('javascript:alert(1)//github.com/a/b'), follow),
    ).toBeNull()
    expect(evidenceHref({ path: 'https://evil.test/x' }, agent(), follow)).toBeNull()
  })

  it('encodes each segment of the path and refuses one that climbs out', () => {
    expect(evidenceHref({ path: 'docs/a b#c?.md' }, agent(), follow)).toBe(
      'https://github.com/acme/shop/blob/abcdef1234567/docs/a%20b%23c%3F.md',
    )
    expect(evidenceHref({ path: '../secrets' }, agent(), follow)).toBeNull()
    expect(evidenceHref({ path: '/etc/passwd' }, agent(), follow)).toBeNull()
    expect(
      evidenceHref({ path: '../secrets' }, code('https://github.com/acme/b'), follow),
    ).toBeNull()
  })
})
