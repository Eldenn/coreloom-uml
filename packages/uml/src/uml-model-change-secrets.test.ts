import { describe, expect, it } from 'vitest'
import { type ModelChangeInput, modelChangeSchema, secretLikeProblem } from './index.ts'

const parse = (input: ModelChangeInput) => modelChangeSchema.parse(input)

const CLU = `clu_${'a1B2'.repeat(10)}`
const GHP = `ghp_${'Z9y8'.repeat(9)}`

const create = (description: string) =>
  parse({
    op: 'create_element',
    key: 'payments',
    kind: 'component',
    label: 'Payments',
    description,
  })

describe('secretLikeProblem', () => {
  it('finds an API key of the account in a description, without repeating it', () => {
    const changes = [parse({ op: 'deprecate_element', key: 'api' }), create(`Use the key ${CLU}`)]
    const problem = secretLikeProblem(changes)
    expect(problem).toEqual({
      code: 'secret_like',
      index: 1,
      message:
        'changes[1].description holds a value that looks like a secret (a key or a token): the whole batch is refused. Remove it and send the batch again.',
    })
    expect(JSON.stringify(problem)).not.toContain(CLU)
  })

  it('finds a GitHub token in an evidence path', () => {
    const change = parse({
      op: 'deprecate_element',
      key: 'api',
      evidence: [{ path: 'docs/a.md' }, { path: `config/${GHP}.txt` }],
    })
    expect(secretLikeProblem([change])?.message).toMatch(/^changes\[0\]\.evidence\[1\]\.path holds/)
  })

  it('finds one in the summary of the batch', () => {
    const problem = secretLikeProblem([create('Takes payments.')], `Token ${GHP}`)
    expect(problem?.message).toMatch(/^summary holds/)
    expect(problem?.index).toBeUndefined()
  })

  it.each([
    ['an Anthropic key', `sk-ant-api03-${'x'.repeat(30)}`],
    ['an OpenAI key', `sk-proj-${'A'.repeat(30)}`],
    ['a Stripe secret key', `sk_live_${'4'.repeat(24)}`],
    ['a fine-grained GitHub token', `github_pat_${'1'.repeat(40)}`],
    ['an AWS access key id', 'AKIAIOSFODNN7EXAMPLE'],
    ['a PEM private key', '-----BEGIN RSA PRIVATE KEY-----'],
    ['a Slack token', 'xoxb-123456789012-abcdefghij'],
    ['a Google API key', `AIza${'b'.repeat(35)}`],
    ['a JWT', `eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.${'s'.repeat(20)}`],
    ['a GitHub token after an underscore', `API_KEY_ghp_${'a1'.repeat(18)}`],
    ['an API key after an underscore', `token_clu_${'Z9'.repeat(12)}`],
    ['an AWS key id after an underscore', 'X_AKIAIOSFODNN7EXAMPLE'],
    ['a Stripe key inside a model key', `stripe_sk_live_${'4'.repeat(24)}`],
    ['a GitLab token', `glpat-${'x1Y2'.repeat(5)}`],
    ['an npm token', `npm_${'a'.repeat(36)}`],
    ['a webhook signing secret', `whsec_${'k'.repeat(32)}`],
    ['a Hugging Face token', `hf_${'Q'.repeat(34)}`],
    ['credentials in a URL', 'postgres://app:s3cret@db.internal:5432/shop'],
    ['a token as the user of a URL', 'https://oauth2:abc123@gitlab.com/group/repo.git'],
  ])('finds %s', (_, secret) => {
    expect(secretLikeProblem([create(`see ${secret}`)])?.code).toBe('secret_like')
  })

  it('leaves names and texts that only hold a prefix alone', () => {
    const texts = [
      'risk-assessment-for-the-new-module',
      'desk-booking-system',
      'The clu_ prefix names API keys.',
      'Calls Stripe with sk_live keys kept in the vault.',
      'ghp_ tokens are refused.',
      'Calls https://api.stripe.com/v1/charges and mails ops@example.com.',
      'postgres://db.internal:5432/shop',
      'self_hf_short',
      'the npm_ prefix',
    ]
    for (const text of texts) expect(secretLikeProblem([create(text)]), text).toBeNull()
  })
})
