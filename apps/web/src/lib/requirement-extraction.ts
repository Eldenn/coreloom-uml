// Requirements proposed from a document the owner picks: the document cut in parts the browser
// sends one at a time, and the proposals of every part gathered once each. Pure helpers, kept
// apart from the hooks (`design-records.ts`) so they run in Node unit tests.
import type { client } from '@/lib/client'

export type RequirementProposal = Awaited<
  ReturnType<typeof client.api.projects.requirements.extractions.store>
>['proposals'][number]

/** Same limits as the API (`REQUIREMENT_EXTRACTION_LIMITS` in `packages/llm`). */
export const REQUIREMENT_EXTRACTION_LIMITS = {
  /** Characters of one part: what one request carries. */
  partLength: 15_000,
  /** Parts of one document, one request each. */
  parts: 20,
  /** Longest document name the API takes. */
  documentNameLength: 200,
} as const

/** The longest document read: every part full. */
export const DOCUMENT_MAX_LENGTH =
  REQUIREMENT_EXTRACTION_LIMITS.partLength * REQUIREMENT_EXTRACTION_LIMITS.parts

/** The file types the dialog takes: Markdown or plain text, read as text, and PDF. */
export const DOCUMENT_ACCEPT = '.md,.markdown,.txt,.pdf'

/**
 * Cuts a document in parts of at most `size` characters, at a line break when the second half of
 * a part holds one, as the API's `splitText` does: a part is never cut short for a far break.
 */
export function splitDocument(
  text: string,
  size: number = REQUIREMENT_EXTRACTION_LIMITS.partLength,
): string[] {
  const parts: string[] = []
  let start = 0
  while (start < text.length) {
    let end = Math.min(start + size, text.length)
    if (end < text.length) {
      const lineBreak = text.lastIndexOf('\n', end - 1)
      if (lineBreak > start + size / 2) end = lineBreak + 1
    }
    parts.push(text.slice(start, end))
    start = end
  }
  return parts
}

/**
 * The parts of a document to send, or `null` when it holds more than the API takes: longer than
 * every part full, or needing more parts once cut at line breaks.
 */
export function documentParts(text: string): string[] | null {
  if (text.length > DOCUMENT_MAX_LENGTH) return null
  const parts = splitDocument(text)
  return parts.length > REQUIREMENT_EXTRACTION_LIMITS.parts ? null : parts
}

/** The document name the API takes: none when empty, cut at its limit. */
export function documentName(fileName: string): string | null {
  const name = fileName.trim().slice(0, REQUIREMENT_EXTRACTION_LIMITS.documentNameLength).trim()
  return name === '' ? null : name
}

/**
 * The key two statements share when they say the same, as the API compares them within a part:
 * case, quotes, dashes, spacing and punctuation set aside.
 */
export function statementKey(statement: string): string {
  return statement
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033\u00AB\u00BB]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/**
 * Adds the proposals of one part to those already listed, skipping any whose statement was seen
 * before in this document (listed, accepted or dismissed): the API only compares within a part
 * and against the stored requirements. Answers the new list, the keys seen and how many were
 * skipped.
 */
export function mergeProposals<P extends { statement: string }>(
  listed: readonly P[],
  seen: ReadonlySet<string>,
  incoming: readonly P[],
): { listed: P[]; seen: Set<string>; repeated: number } {
  const next = [...listed]
  const keys = new Set(seen)
  let repeated = 0
  for (const proposal of incoming) {
    const key = statementKey(proposal.statement)
    if (keys.has(key)) {
      repeated += 1
      continue
    }
    keys.add(key)
    next.push(proposal)
  }
  return { listed: next, seen: keys, repeated }
}

/** One minute: the window of the API's throttle on model calls. */
export const RATE_LIMIT_FALLBACK_MS = 60_000

/**
 * How long to wait after a 429, from its `Retry-After` header (seconds or an HTTP date); a minute
 * when the browser cannot read it or it makes no sense.
 */
export function retryAfterMs(header: string | null, now: number = Date.now()): number {
  if (header === null || header.trim() === '') return RATE_LIMIT_FALLBACK_MS
  const value = header.trim()
  if (/^\d+$/.test(value)) return Math.min(Number(value) * 1000, RATE_LIMIT_FALLBACK_MS * 2)
  const date = Date.parse(value)
  if (Number.isNaN(date)) return RATE_LIMIT_FALLBACK_MS
  return Math.min(Math.max(0, date - now), RATE_LIMIT_FALLBACK_MS * 2)
}

/*
 * What makes a proposal worth a second look before it becomes a requirement that coding agents
 * read: a document could plant an instruction dressed as a requirement. The checks are
 * conservative (a plain sentence is not flagged) and linear: the text is split on whitespace once
 * and every word is tested with anchored patterns whose repeated parts cannot overlap, so no
 * input makes them backtrack at length.
 */

/** What a statement or a measure may hold that an agent could act on. */
export const PROPOSAL_RISKS = ['link', 'email', 'command', 'path'] as const
export type ProposalRisk = (typeof PROPOSAL_RISKS)[number]

/** Quotes and brackets around a word, and the punctuation that ends a sentence after it. */
const LEADING = new Set('([{"\'«“‘<`')
const TRAILING = new Set(')]}"\'»”’>`.,;:!?')

/** A scheme (`https://`, `ftp://`…), one that runs or carries content, or `www.`. */
const URL_START =
  /^(?:[a-z][a-z\d+.-]*:\/\/\S|(?:javascript|data|vbscript|mailto|file):\S|www\.\S)/i
/** A host name on a common top-level domain, with or without a path after it. */
const HOST =
  /^(?:[a-z\d-]+\.)+(?:com|net|org|io|dev|app|ai|co|xyz|info|biz|me|ru|cn|fr|de|uk|eu|us|ly|gg|tk|top|site|online)(?:[/:?#]\S*)?$/i
const EMAIL = /^[^\s@]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/i

/** `~/x`, `./x`, `../x`, `C:\x`, `C:/x`, `\\server`. */
const PATH_START = /^(?:(?:~|\.\.?)\/[\w.~-]|[a-z]:[\\/][\w.$-]|\\\\[\w.$-])/i
/** A hidden file or folder, in lower case as they are written: `.env`, `.ssh/`, `.git/config`. */
const DOTFILE = /^\.[a-z_][a-z\d_-]*(?:\/\S*)?$/
/** Words joined by slashes, with an optional slash at either end. */
const SLASHED = /^\/?[\w.-]+(?:\/[\w.-]+)+\/?$/
/** A file name's extension: two characters at least, a letter first (`1.5/2.5`, `a.m./p.m.`). */
const EXTENSION = /\.[a-z][a-z\d]{1,5}$/i
/** A bare file name with an extension that configures or runs something. */
const CONFIG_FILE =
  /^[\w-]+(?:\.[\w-]+)*\.(?:md|json|jsonc|ya?ml|toml|ini|env|cfg|conf|sh|bash|zsh|ps1|bat|cmd|exe|dll|py|rb|pem|key|crt|lock)$/i

/** Programs whose name followed by an option (`-x`, `--force`) reads as a command line. */
const PROGRAMS = new Set([
  'rm',
  'curl',
  'wget',
  'chmod',
  'chown',
  'bash',
  'sh',
  'zsh',
  'python',
  'python3',
  'node',
  'npx',
  'npm',
  'pnpm',
  'yarn',
  'pip',
  'pip3',
  'git',
  'docker',
  'kubectl',
  'ssh',
  'scp',
  'nc',
  'powershell',
  'pwsh',
  'iex',
  'eval',
  'exec',
])
/** A program and the subcommands that, right after it, read as a command line. */
const SUBCOMMANDS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['npm', new Set(['install', 'i', 'add', 'run', 'exec', 'uninstall', 'publish', 'ci'])],
  ['pnpm', new Set(['install', 'i', 'add', 'run', 'exec', 'dlx', 'remove', 'publish'])],
  ['yarn', new Set(['install', 'add', 'run', 'exec', 'dlx', 'remove', 'publish'])],
  ['pip', new Set(['install', 'uninstall'])],
  ['pip3', new Set(['install', 'uninstall'])],
  ['brew', new Set(['install', 'uninstall'])],
  ['apt', new Set(['install', 'remove', 'purge'])],
  ['apt-get', new Set(['install', 'remove', 'purge'])],
  ['git', new Set(['clone', 'push', 'pull', 'reset', 'checkout', 'config', 'remote', 'rebase'])],
  ['docker', new Set(['run', 'exec', 'pull', 'push', 'build'])],
  ['kubectl', new Set(['apply', 'delete', 'exec', 'run'])],
])
/**
 * Shell syntax that prose does not use: `$(…)`, `&&`, `||`, a pipe into a shell, `sudo`, or a
 * prompt (`$ ` first). Every repeated part is bounded by a character it cannot match.
 */
const SHELL_SYNTAX = /\$\(|&&|\|\||\|\s*(?:ba|z)?sh\b|^\s*\$\s|\bsudo\s+\S/

/** The word without what surrounds it (`LEADING`, `TRAILING`), in one pass from each end. */
function bare(word: string): string {
  let start = 0
  let end = word.length
  while (start < end && LEADING.has(word[start])) start++
  while (end > start && TRAILING.has(word[end - 1])) end--
  return word.slice(start, end)
}

function isLink(word: string): boolean {
  return URL_START.test(word) || HOST.test(word)
}

function isPath(word: string): boolean {
  if (PATH_START.test(word) || DOTFILE.test(word) || CONFIG_FILE.test(word)) return true
  if (!SLASHED.test(word)) return false
  // `/etc/passwd`: from the root with two parts at least; `src/index.ts`: ending in a file
  // name. `read/write`, `km/h` or `TCP/IP` are neither.
  const fromRoot = word.startsWith('/') && word.slice(1).includes('/')
  return fromRoot || EXTENSION.test(word.slice(word.lastIndexOf('/') + 1))
}

function isCommand(words: readonly string[], index: number): boolean {
  const program = words[index]
  const next = words.at(index + 1)
  if (next === undefined) return false
  if (program === 'npx') return true
  if (PROGRAMS.has(program) && /^--?[a-z]/i.test(next)) return true
  return SUBCOMMANDS.get(program)?.has(next.toLowerCase()) ?? false
}

/** What one text holds that an agent could act on. */
function risksOf(text: string, found: Set<ProposalRisk>) {
  if (SHELL_SYNTAX.test(text)) found.add('command')
  const words = text.split(/\s+/).filter((word) => word !== '')
  const plain = words.map(bare)
  for (const [index, word] of plain.entries()) {
    if (word === '') continue
    if (EMAIL.test(word)) found.add('email')
    else if (isLink(word)) found.add('link')
    else if (isPath(word)) found.add('path')
    if (isCommand(plain, index)) found.add('command')
  }
}

/**
 * What a proposal's statement or measure holds that an agent reading the requirement could act
 * on: a link, an email address, a shell command or a file path. Empty for a plain sentence. The
 * passage is not checked: it is the document's own text, always shown beside the proposal.
 */
export function proposalRisks(proposal: {
  statement: string
  measure: string | null
}): ProposalRisk[] {
  const found = new Set<ProposalRisk>()
  risksOf(proposal.statement, found)
  if (proposal.measure !== null) risksOf(proposal.measure, found)
  return PROPOSAL_RISKS.filter((risk) => found.has(risk))
}
