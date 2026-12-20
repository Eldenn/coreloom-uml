import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { checkRequirements, requirementFailure } from '../src/check-requirements.ts'
import { CliError, ExitCode } from '../src/errors.ts'
import type { RequirementStatus, RequirementStatusReport } from '../src/requirements-api.ts'
import { API_KEY, recordingIo, tempDir } from './fixtures.ts'

const COMMIT = '0123456789abcdef0123456789abcdef01234567'

function verdict(
  value: 'met' | 'partial' | 'not_met' | 'undecidable',
  fields: Partial<NonNullable<RequirementStatus['verdict']>> = {},
): NonNullable<RequirementStatus['verdict']> {
  return {
    verdict: value,
    commit: COMMIT,
    stale: false,
    resolution: 'open',
    evidence: [],
    provider: { kind: 'mistral', model: 'mistral-small-latest' },
    ...fields,
  }
}

function requirement(
  id: number,
  priority: 'must' | 'should',
  value: RequirementStatus['verdict'],
): RequirementStatus {
  return { id, statement: `Requirement ${id}`, category: 'functional', priority, verdict: value }
}

function report(requirements: RequirementStatus[]): RequirementStatusReport {
  return { project: { id: 7 }, requirements }
}

/** A fake API: the requirement status of project 7. */
class StatusApi {
  current: RequirementStatusReport = report([])
  reply: { status: number; body: unknown } | null = null
  readonly requests: string[] = []
  private server: Server | null = null
  url = ''

  async start() {
    this.server = createServer((request, response) => {
      request.resume()
      request.on('end', () => {
        this.requests.push(`${request.method} ${request.url}`)
        const json = (status: number, body: unknown) => {
          response.writeHead(status, { 'content-type': 'application/json' })
          response.end(JSON.stringify(body))
        }
        if (this.reply) return json(this.reply.status, this.reply.body)
        if (request.headers.authorization !== `Bearer ${API_KEY}`) {
          return json(401, { error: { message: 'Unauthorized' } })
        }
        if (request.method === 'GET' && request.url === '/projects/7/requirements/status') {
          return json(200, { ...this.current, counts: { requirements: 0 } })
        }
        return json(404, { error: { message: 'Project not found' } })
      })
    })
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve))
    this.url = `http://127.0.0.1:${(this.server?.address() as AddressInfo).port}`
  }

  async stop() {
    await new Promise((resolve) => this.server?.close(resolve))
  }
}

let api: StatusApi
let dir: Awaited<ReturnType<typeof tempDir>>
let env: NodeJS.ProcessEnv

beforeEach(async () => {
  api = new StatusApi()
  await api.start()
  dir = await tempDir()
  env = { CORELOOM_UML_API_KEY: API_KEY, XDG_CONFIG_HOME: dir.path }
})

afterEach(async () => {
  await api.stop()
  await dir.cleanup()
})

function check(options: Partial<Parameters<typeof checkRequirements>[0]> = {}) {
  const recorder = recordingIo()
  const run = checkRequirements({
    cwd: dir.path,
    io: recorder.io,
    env,
    apiUrl: api.url,
    project: '7',
    ...options,
  })
  return { run, recorder }
}

it('passes and prints each requirement with its verdict', async () => {
  api.current = report([
    requirement(1, 'must', verdict('met')),
    requirement(2, 'must', null),
    requirement(3, 'should', verdict('not_met')),
    requirement(4, 'must', verdict('partial', { stale: true })),
  ])
  const { run, recorder } = check()

  expect(await run).toBe(ExitCode.Ok)
  expect(api.requests).toEqual(['GET /projects/7/requirements/status'])
  const output = recorder.output()
  expect(output).toContain('Requirements of project 7 (4 requirements, 3 must):')
  expect(output).toContain('✓ must   #1 Requirement 1')
  expect(output).toContain('met (commit 0123456789ab)')
  expect(output).toContain('· must   #2 Requirement 2')
  expect(output).toContain('no verdict')
  // A should requirement is listed, never failed.
  expect(output).toContain('· should #3 Requirement 3')
  expect(output).toContain('not met (commit 0123456789ab)')
  expect(output).toContain('partial (commit 0123456789ab, stale)')
  expect(output).toContain(
    'Passed: no must requirement fails the check. 1 must requirement with no verdict.',
  )
})

it('fails with 6 on a must requirement not met, and prints why', async () => {
  api.current = report([
    requirement(1, 'must', verdict('met')),
    requirement(2, 'must', verdict('not_met')),
  ])
  const { run, recorder } = check()

  expect(await run).toBe(ExitCode.RequirementsNotMet)
  expect(recorder.output()).toContain('✗ must   #2 Requirement 2')
  expect(recorder.output()).toContain('Failed: 1 must requirement fails the check.')
})

it('never fails on a verdict the owner dismissed, nor on one marked done until judged again', async () => {
  api.current = report([
    requirement(1, 'must', verdict('not_met', { resolution: 'dismissed' })),
    requirement(2, 'must', verdict('partial', { resolution: 'done' })),
  ])
  const { run, recorder } = check({ failOn: 'partial' })
  expect(await run).toBe(ExitCode.RequirementsNotMet)
  expect(recorder.output()).toContain('not met (commit 0123456789ab, dismissed by the owner)')
  expect(recorder.output()).toContain('✗ must   #2 Requirement 2')

  api.current = report([requirement(1, 'must', verdict('not_met', { resolution: 'dismissed' }))])
  expect(await check().run).toBe(ExitCode.Ok)
})

it('fails on partial only with --fail-on partial', async () => {
  api.current = report([requirement(1, 'must', verdict('partial'))])
  expect(await check().run).toBe(ExitCode.Ok)
  expect(await check({ failOn: 'partial' }).run).toBe(ExitCode.RequirementsNotMet)
})

it('passes an undecidable must by default, and fails it with --fail-on-undecidable', async () => {
  api.current = report([requirement(1, 'must', verdict('undecidable'))])
  expect(await check().run).toBe(ExitCode.Ok)
  expect(await check({ failOnUndecidable: true }).run).toBe(ExitCode.RequirementsNotMet)
})

it('fails on a stale verdict only with --require-current', async () => {
  api.current = report([requirement(1, 'must', verdict('met', { stale: true }))])
  expect(await check().run).toBe(ExitCode.Ok)
  const current = check({ requireCurrent: true })
  expect(await current.run).toBe(ExitCode.RequirementsNotMet)
  expect(current.recorder.output()).toContain('stale, and --require-current is set')
})

it('prints one JSON object with --json, and nothing else on stdout', async () => {
  api.current = report([
    requirement(1, 'must', verdict('not_met')),
    requirement(2, 'should', verdict('partial')),
  ])
  const { run, recorder } = check({ json: true, failOn: 'partial' })

  expect(await run).toBe(ExitCode.RequirementsNotMet)
  expect(recorder.lines).toHaveLength(1)
  expect(JSON.parse(recorder.lines[0] ?? '')).toMatchObject({
    ok: false,
    exitCode: 6,
    failOn: 'partial',
    failOnUndecidable: false,
    requireCurrent: false,
    projectId: 7,
    failing: [{ id: 1, reason: 'not_met' }],
    project: { id: 7 },
    requirements: [{ id: 1 }, { id: 2 }],
  })
})

it('exits with 1 on an error: refused key, flags off, unexpected answer, bad options', async () => {
  api.reply = { status: 403, body: { error: { message: 'Forbidden' } } }
  await expect(check().run).rejects.toThrow('The API key lacks the read ability.')
  api.reply = { status: 404, body: { error: { message: 'Not found' } } }
  await expect(check().run).rejects.toThrow('requirement verdicts, requirements and code maps')
  api.reply = { status: 200, body: { project: { id: 7 }, requirements: [{ id: 'x' }] } }
  const unexpected = check().run
  await expect(unexpected).rejects.toThrow('Unexpected answer')
  await expect(unexpected).rejects.toMatchObject({ exitCode: ExitCode.Error })
  api.reply = null

  await expect(check({ failOn: 'error' }).run).rejects.toThrow(
    'Invalid --fail-on: error (expected not_met or partial with --requirements).',
  )
  await expect(check({ project: undefined }).run).rejects.toThrow(CliError)
  await expect(check({ env: { XDG_CONFIG_HOME: dir.path } }).run).rejects.toThrow('No API key')
})

it('shows an API error message’s control characters as spaces', async () => {
  api.reply = { status: 500, body: { error: { message: 'Boom\u001b[2J\u2028gone' } } }
  await expect(check().run).rejects.toThrow('The API answered 500: Boom [2J gone.')
})

it('keeps its own fields in --json whatever the API sends', async () => {
  api.reply = {
    status: 200,
    body: {
      ...report([requirement(1, 'must', verdict('not_met'))]),
      ok: true,
      exitCode: 0,
      failing: [],
      failOn: 'partial',
      requireCurrent: true,
    },
  }
  const { run, recorder } = check({ json: true })
  expect(await run).toBe(ExitCode.RequirementsNotMet)
  const printed = JSON.parse(recorder.lines[0] ?? '')
  expect(printed).toMatchObject({
    ok: false,
    exitCode: 6,
    failOn: 'not_met',
    requireCurrent: false,
    failing: [{ id: 1, reason: 'not_met' }],
  })
  expect(Object.keys(printed).slice(0, 3)).toEqual(['ok', 'exitCode', 'failOn'])
})

it('shows a requirement’s control characters as spaces', async () => {
  api.current = report([
    { ...requirement(1, 'must', verdict('met')), statement: 'Owner\u001b[2Jonly\u202e here' },
  ])
  const { run, recorder } = check()
  expect(await run).toBe(ExitCode.Ok)
  expect(recorder.output()).toContain('#1 Owner [2Jonly  here')
})

it('decides each requirement as the gate says (pure)', () => {
  const gate = { failOn: 'not_met' as const, failOnUndecidable: false, requireCurrent: false }
  expect(requirementFailure(requirement(1, 'must', verdict('not_met')), gate)).toBe('not_met')
  expect(requirementFailure(requirement(1, 'should', verdict('not_met')), gate)).toBeNull()
  expect(requirementFailure(requirement(1, 'must', null), gate)).toBeNull()
  expect(
    requirementFailure(requirement(1, 'must', verdict('met', { stale: true })), {
      ...gate,
      requireCurrent: true,
    }),
  ).toBe('stale')
})
