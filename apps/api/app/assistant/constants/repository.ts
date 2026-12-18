import { GRAPHIFY_TESTED_VERSION } from '@coreloom-uml/codemap'

/**
 * The E2B template every repository sandbox starts from: the install's own `base` template (what
 * these sandboxes started from before: Debian, git, Python) plus graphify, pinned to the version
 * `@coreloom-uml/codemap` reads, Node (`node`) and our extractor's bundle (`extractorPath`).
 * `node ace assistant:setup` builds it when the install does not hold it yet. Its name carries
 * what it holds (`repositoryTemplateName`): a new graphify version or a new bundle builds a new
 * template by itself; after any other change here, raise `revision`.
 */
export const REPOSITORY_TEMPLATE = {
  from: 'base',
  graphify: `graphifyy==${GRAPHIFY_TESTED_VERSION}`,
  cpuCount: 2,
  /**
   * Twice the base template's: graphify holds the whole graph in memory. Every repository
   * sandbox gets it, the assistant's too, and a self-hosted install backs it with hugepages
   * (`HUGEPAGES`, `infra/e2b`). graphify running out of it reads as `extraction_failed`: raise
   * it then, with `revision`.
   */
  memoryMB: 1024,
  /**
   * Free disk asked for the clone (`cloneMaxBytes`), graphify's work and its graph. Best effort:
   * a self-hosted install (Embed) keeps the base template's disk whatever is asked, about
   * 600 MB free once graphify is installed.
   */
  minFreeDiskMb: 2048,
  /**
   * Node for our extractor (`EXTRACT`): `base` ships Node 20, past its end of life, and the
   * extractor's bundle targets Node 22 or later. The version the API's image runs.
   */
  node: {
    version: '26.3.0',
    /** From https://nodejs.org/dist/v26.3.0/SHASUMS256.txt, for `node-v26.3.0-linux-x64.tar.xz`. */
    sha256: '0ce210831380ab75a5fec0d3fb6b5af0958898016b2cae51cc2fa11057d2f77e',
  },
  /**
   * Where the template holds the extractor's bundle (`CODE_EXTRACT_BUNDLE`, copied in when the
   * template is built, readable by the sandbox's `user`, who runs the commands): what `EXTRACT`
   * runs, as `$EXTRACTOR_BUNDLE`.
   */
  extractorPath: '/opt/coreloom-uml/code-extract.mjs',
  /** The bundle's mode in the template: read by everyone, written by root only. */
  extractorMode: 0o644,
  revision: 2,
} as const

/** Hex characters of the bundle's sha256 in the template's name. */
export const TEMPLATE_BUNDLE_HASH_LENGTH = 12

/**
 * The template's name for the bundle of sha256 `bundleSha256`: graphify's version, the start of
 * the bundle's hash and `revision`. E2B keeps a template under its name (`Template.exists`), so
 * whatever the template holds must be in it. Older templates are left on the install.
 */
export function repositoryTemplateName(bundleSha256: string): string {
  const graphify = GRAPHIFY_TESTED_VERSION.replaceAll('.', '-')
  const bundle = bundleSha256.slice(0, TEMPLATE_BUNDLE_HASH_LENGTH)
  return `coreloom-uml-repository-${graphify}-x${bundle}-r${String(REPOSITORY_TEMPLATE.revision)}`
}

/**
 * The repository sandbox (`services/repository-sandbox.ts`): of an assistant conversation, and
 * of one GitHub code map import (`code-maps/services/code-map-extraction.ts`).
 */
export const REPOSITORY_SANDBOX = {
  /** Where the repository is cloned in the sandbox (its Git folder is `<root>.git`). */
  root: '/home/user/repo',
  /** Running for one message or import: E2B ends it after this should the API die first. */
  timeoutMs: 120_000,
  /**
   * A conversation's sandbox stays awake this long after its last use (a message, a command
   * of the owner's terminal), then E2B pauses it by itself: the next use within it waits for
   * no resume. Each awake sandbox holds its memory (`REPOSITORY_TEMPLATE.memoryMB`).
   */
  idleMs: 5 * 60_000,
  startTimeoutMs: 20_000,
  commandTimeoutMs: 20_000,
  closeTimeoutMs: 5_000,
  /** Answered for a command the sandbox never answered (gone, unreachable). */
  goneExitCode: 125,
  /**
   * Answered for a command past its time: `run`'s own timeout, or a line's `timeout` (`CLONE`,
   * `CLONE_AT`). One meaning: the command did not finish in time. `MAP_EXIT` keeps codes apart.
   */
  timedOutExitCode: 124,
  /**
   * Answered, without asking E2B, for a command whose line or environment holds a secret given
   * to that sandbox (`writeSecret`), with `refusedOutput`: a code no shell answers by itself (not
   * 126 to 128, nor 128 + a signal), so a refusal is never read as the command's own failure.
   * The model's `SHELL` and the owner's `TERMINAL` show the code and the sentence as they would
   * any other; the clone, a code map import (`mapRepository`: not found, or extraction failed
   * for `MAP`) and the source reading (`readSource`: unreadable, or the file left out) take it as
   * a failure like any other code but 0.
   */
  refusedExitCode: 199,
  refusedOutput: 'Refused: this command holds a secret given to this sandbox.\n',
  /** The clone, Git folder included: past this size it is refused, past this time abandoned. */
  cloneMaxBytes: 200 * 1024 * 1024,
  cloneTimeoutMs: 45_000,
  /** The first try, with every file of the history: past it, the files of one commit only. */
  fullCloneTimeoutMs: 25_000,
  /**
   * The clone's own line kills its fetching git this long before the API stops waiting for the
   * line (`cloneKillSeconds`), so a clone the API gave up on never goes on in the sandbox.
   */
  cloneKillMarginMs: 3_000,
  /** One command of the model (`SHELL`): killed in the sandbox after this many seconds. */
  shellSeconds: 30,
  /** The least time between two pieces of a running command's output sent to the screen. */
  liveOutputMs: 250,
  /** A paused sandbox unused this long is killed by `PruneAssistantSandboxesJob`. */
  maxIdleDays: 7,
  /** Most of one command's output read back, in bytes (capped in the sandbox, then here). */
  outputMaxBytes: 20_000,
  /** One message at a time per conversation: the lock ends by itself after this. */
  lockSeconds: 120,
} as const

/**
 * The E2B metadata of a conversation's sandbox (plus its `conversationId`): what
 * `PruneAssistantSandboxesJob` lists to kill a paused one that never got its row (the API died
 * between its creation and the row).
 */
export const ASSISTANT_SANDBOX_METADATA = { purpose: 'assistant-conversation' } as const

/** What the repository tools answer at most. */
export const REPOSITORY_TOOL_LIMITS = {
  listDepth: 2,
  listEntries: 400,
  readLines: 200,
  searchLines: 60,
  searchPerFile: 5,
  searchLineLength: 300,
  queryLength: 200,
  logCommits: 30,
  showLines: 300,
  commandLength: 2000,
} as const

/**
 * The owner's terminal (`TERMINAL`): a person waits longer and reads more than the model does
 * (`shellSeconds`, `outputMaxBytes`). Its answer is streamed, so a long command fits in what a
 * proxy allows one request as long as bytes keep coming.
 */
export const TERMINAL_LIMITS = {
  /** One command: killed in the sandbox after this many seconds. */
  seconds: 120,
  /** Most of one command's output, in bytes (capped in the sandbox, then in the API). */
  outputMaxBytes: 200_000,
  /** A silent stream says it is alive this often (Cloudflare closes one silent for 100 seconds). */
  heartbeatMs: 15_000,
} as const

/** Commands of the owner's terminal, per user and per minute. */
export const TERMINAL_COMMANDS_PER_MINUTE = 60

/** The most of the terminal's folder answered, in characters. */
export const TERMINAL_CWD_MAX_LENGTH = 300

/** When the daily prune of idle repository sandboxes runs (cron, UTC). */
export const SANDBOX_PRUNE_SCHEDULE = { key: 'assistant-sandboxes-prune', pattern: '30 3 * * *' }
