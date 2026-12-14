/**
 * What one extraction may read and spend. The extractor reads code that may be hostile (the
 * GitHub import's sandbox reads any repository): every bound is checked inside it, and a file
 * past one is skipped and counted, never a reason to fail the whole map.
 */
export const EXTRACT_LIMITS = {
  /** Files listed under the root (sources and manifests); the rest is skipped. */
  files: 20_000,
  /** One file larger than this is skipped unread (real sources stay far below). */
  fileBytes: 1024 * 1024,
  /** Bytes read in all; past it the remaining files are skipped. */
  totalBytes: 64 * 1024 * 1024,
  /** Wall time of one extraction; past it the remaining files are skipped. */
  totalMs: 120_000,
  /** Folder depth below the root; deeper folders are not walked. */
  folderDepth: 32,
  /** Syntax tree depth the readers walk; what lies deeper is not read. */
  syntaxDepth: 256,
  /** `extends` hops followed from one tsconfig (each one inside the root). */
  extendsDepth: 8,
  /** Parents read from one `extends` array; the rest are ignored. */
  extendsParents: 16,
  /** `extends` hops followed for a whole repository (each config is resolved once, cached). */
  extendsHops: 64,
  /** Routes one file may declare; past it the file's other routes are dropped and counted. */
  routesPerFile: 5_000,
  /** Middleware names kept on one route (each name once). */
  middlewarePerRoute: 32,
  /**
   * Characters of an identifier (a class, a table) a reader turns into a name; a longer one is
   * skipped before any pattern runs on it (no real code needs more, and it bounds every regex).
   */
  identifierLength: 200,
  /**
   * The least number of bytes a span needs for its `contentHash` (decision O18): a shorter span
   * (a one-line constant, a tiny file) could be found back from its sha256 by trying the few
   * texts it can hold, so it carries no hash. A reader treats a node without a hash as unknown.
   * The API keys every hash per project on receipt (`keyContentHashes`), so a stored hash is
   * never the sha256 of the code.
   */
  hashMinBytes: 128,
  /**
   * Bytes of graphify's `graph.json` the sandbox entry point parses (whole, within the heap the
   * API gives it); a larger one is refused before it is read. The same as `extractGraphBytes`
   * of the API's `GITHUB_IMPORT_LIMITS`, which the `EXTRACT` line checks first.
   */
  graphBytes: 64 * 1024 * 1024,
} as const

export type ExtractLimits = { [K in keyof typeof EXTRACT_LIMITS]: number }
