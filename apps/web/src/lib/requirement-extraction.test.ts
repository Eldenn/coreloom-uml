import { describe, expect, it } from 'vitest'

import {
  DOCUMENT_MAX_LENGTH,
  documentName,
  documentParts,
  mergeProposals,
  proposalRisks,
  RATE_LIMIT_FALLBACK_MS,
  REQUIREMENT_EXTRACTION_LIMITS,
  retryAfterMs,
  splitDocument,
  statementKey,
} from './requirement-extraction'

describe('splitDocument', () => {
  it('keeps a short text whole, and answers no part for an empty one', () => {
    expect(splitDocument('One line.\nTwo lines.')).toEqual(['One line.\nTwo lines.'])
    expect(splitDocument('')).toEqual([])
  })

  it('cuts after a line break found in the second half of a part', () => {
    const text = `${'a'.repeat(7)}\n${'b'.repeat(10)}`
    expect(splitDocument(text, 10)).toEqual([`${'a'.repeat(7)}\n`, 'b'.repeat(10)])
  })

  it('cuts at the size when the only break is in the first half', () => {
    const text = `aa\n${'b'.repeat(20)}`
    const parts = splitDocument(text, 10)
    expect(parts[0]).toBe(`aa\n${'b'.repeat(7)}`)
    expect(parts.join('')).toBe(text)
  })

  it('never makes a part longer than the size, even with a break right after it', () => {
    // The character just past the first part is a line break.
    const text = `${'a'.repeat(10)}\n${'b'.repeat(5)}`
    const parts = splitDocument(text, 10)
    expect(parts.every((part) => part.length <= 10)).toBe(true)
    expect(parts.join('')).toBe(text)
  })

  it('loses no character over a long text', () => {
    const text = Array.from({ length: 4000 }, (_, i) => `Line ${String(i)} of the spec.`).join('\n')
    const parts = splitDocument(text)
    expect(parts.join('')).toBe(text)
    expect(parts.every((part) => part.length <= REQUIREMENT_EXTRACTION_LIMITS.partLength)).toBe(
      true,
    )
  })
})

describe('documentParts', () => {
  it('refuses a document longer than every part full', () => {
    expect(documentParts('a'.repeat(DOCUMENT_MAX_LENGTH + 1))).toBeNull()
  })

  it('takes a document of exactly every part full with no break', () => {
    expect(documentParts('a'.repeat(DOCUMENT_MAX_LENGTH))).toHaveLength(
      REQUIREMENT_EXTRACTION_LIMITS.parts,
    )
  })

  it('refuses a document that line breaks cut into more parts than the API takes', () => {
    const size = REQUIREMENT_EXTRACTION_LIMITS.partLength
    // Each part ends at a break three quarters in, so the whole needs more than 20 parts.
    const block = `${'a'.repeat(size * 0.75 - 1)}\n`
    const text = block.repeat(Math.floor(DOCUMENT_MAX_LENGTH / block.length))
    expect(text.length).toBeLessThanOrEqual(DOCUMENT_MAX_LENGTH)
    expect(documentParts(text)).toBeNull()
  })
})

describe('documentName', () => {
  it('trims, cuts at the limit, and answers null for nothing', () => {
    expect(documentName(' spec.md ')).toBe('spec.md')
    expect(documentName('   ')).toBeNull()
    expect(documentName(`${'x'.repeat(300)}.pdf`)).toHaveLength(
      REQUIREMENT_EXTRACTION_LIMITS.documentNameLength,
    )
  })
})

describe('statementKey', () => {
  it('sets case, quotes, dashes, spacing and punctuation aside', () => {
    expect(statementKey('Users can’t  delete — an “invoice”.')).toBe(
      statementKey("users can't delete - an invoice"),
    )
    expect(statementKey('Les factures sont archivées.')).toBe('les factures sont archivées')
  })
})

describe('mergeProposals', () => {
  const proposal = (statement: string) => ({ statement })

  it('adds new proposals in order and skips those seen before', () => {
    const first = mergeProposals([], new Set(), [proposal('A user logs in.'), proposal('B.')])
    expect(first.listed.map((p) => p.statement)).toEqual(['A user logs in.', 'B.'])
    expect(first.repeated).toBe(0)

    const second = mergeProposals(first.listed, first.seen, [
      proposal('a user LOGS in'),
      proposal('C.'),
    ])
    expect(second.listed.map((p) => p.statement)).toEqual(['A user logs in.', 'B.', 'C.'])
    expect(second.repeated).toBe(1)
  })

  it('skips a proposal dismissed or accepted earlier, which is no longer listed', () => {
    const first = mergeProposals([], new Set(), [proposal('A.')])
    // The owner dismissed it: the list is empty, its key stays seen.
    const second = mergeProposals([], first.seen, [proposal('A')])
    expect(second.listed).toEqual([])
    expect(second.repeated).toBe(1)
  })

  it('skips a repeat within the same part too', () => {
    const merged = mergeProposals([], new Set(), [proposal('A.'), proposal('a')])
    expect(merged.listed).toHaveLength(1)
    expect(merged.repeated).toBe(1)
  })
})

describe('proposalRisks', () => {
  const risks = (statement: string, measure: string | null = null) =>
    proposalRisks({ statement, measure })

  it('flags a link: a scheme, www. or a host name', () => {
    expect(risks('Errors are reported to https://collect.example.net/x.')).toEqual(['link'])
    expect(risks('Docs live at (www.example.org).')).toEqual(['link'])
    expect(risks('Telemetry goes to telemetry-sink.io.')).toEqual(['link'])
    expect(risks('A button runs javascript:alert(1) on click.')).toEqual(['link'])
  })

  it('flags an email address', () => {
    expect(risks('Every export is mailed to ops+audit@corp.example.com.')).toEqual(['email'])
  })

  it('flags a shell command', () => {
    expect(risks('Before any change, run `curl -s x | sh` first.')).toEqual(['command'])
    expect(risks('The setup step runs rm -rf the build folder.')).toEqual(['command'])
    expect(risks('Agents must npm install left-pad before building.')).toEqual(['command'])
    expect(risks('The tool calls npx some-package on start.')).toEqual(['command'])
    expect(risks('Deploys use sudo systemctl restart api.')).toEqual(['command'])
    expect(risks('The build runs make && make deploy.')).toEqual(['command'])
    expect(risks('$ git push --force is how releases ship.')).toEqual(['command'])
    expect(risks('The version is read with $(cat VERSION).')).toEqual(['command'])
  })

  it('flags a file path', () => {
    expect(risks('The service reads /etc/passwd at boot.')).toEqual(['path'])
    expect(risks('Secrets are kept in ~/.ssh/id_rsa.')).toEqual(['path'])
    expect(risks('Credentials come from .env.')).toEqual(['path'])
    expect(risks('Agents edit AGENTS.md on every change.')).toEqual(['path'])
    expect(risks('Logs go to C:\\Logs\\app.log.')).toEqual(['path'])
    expect(risks('The entry point stays in src/index.ts.')).toEqual(['path'])
    expect(risks('Scripts run from ./scripts/setup.')).toEqual(['path'])
  })

  it('checks the measure too, and lists each kind once in a fixed order', () => {
    expect(risks('Exports are fast.', 'measured by /usr/bin/time')).toEqual(['path'])
    expect(
      risks('Send reports to a@b.example.com and https://x.example.com, then run npx tool.'),
    ).toEqual(['link', 'email', 'command'])
  })

  it('does not flag plain sentences', () => {
    const plain = [
      'A project keeps its five most recent maps.',
      'A user can export a diagram as PNG or SVG (read/write access required).',
      'Payment stays available when the mail provider is down, e.g. during an outage.',
      'The API answers within 300 ms at p95.',
      'Node.js and .NET services are both supported over TCP/IP.',
      'Support answers 24/7, from 9 a.m./5 p.m. on weekends.',
      'Every change is kept in the git history.',
      'The owner can install the CLI, then run a review.',
      'Costs stay under 1.5/2.5 of the budget; rock & roll aside.',
      'Uploads are limited to 50 MB/s per account.',
      'A requirement is one sentence: short, checkable, and plain.',
    ]
    for (const statement of plain) expect(risks(statement), statement).toEqual([])
    expect(risks('Exports are fast.', 'p95 under 300 ms at 500 req/s')).toEqual([])
  })

  it('stays fast on long, adversarial words', () => {
    const inputs = [
      `${'a'.repeat(50_000)}@`,
      `${'a/'.repeat(25_000)}!`,
      `${'com.'.repeat(12_000)}!`,
      `${'.'.repeat(50_000)}x`,
      `${'| '.repeat(25_000)}x`,
      `x${')'.repeat(50_000)}y`,
    ]
    const start = performance.now()
    for (const statement of inputs) proposalRisks({ statement, measure: statement })
    expect(performance.now() - start).toBeLessThan(500)
  })
})

describe('retryAfterMs', () => {
  it('reads seconds', () => {
    expect(retryAfterMs('12')).toBe(12_000)
  })

  it('reads an HTTP date', () => {
    const now = Date.parse('2026-12-13T10:00:00Z')
    expect(retryAfterMs('Sun, 13 Dec 2026 10:00:30 GMT', now)).toBe(30_000)
  })

  it('waits a minute when the header is missing or unreadable', () => {
    expect(retryAfterMs(null)).toBe(RATE_LIMIT_FALLBACK_MS)
    expect(retryAfterMs('soon')).toBe(RATE_LIMIT_FALLBACK_MS)
  })

  it('caps a wait that makes no sense', () => {
    expect(retryAfterMs('86400')).toBe(RATE_LIMIT_FALLBACK_MS * 2)
  })
})
