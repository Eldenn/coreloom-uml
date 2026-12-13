import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * The extractor's bundle as this server holds it (`packages/code-extract`, built into
 * `dist/code-extract.mjs` with the API's image, see `apps/api/Dockerfile`, or locally by
 * `pnpm --filter @coreloom-uml/code-extract build`): the file `RepositorySandbox.ensureTemplate`
 * copies into the repository template, to `REPOSITORY_TEMPLATE.extractorPath`. The API never runs
 * it: only a repository sandbox does (`EXTRACT`).
 */
export const CODE_EXTRACT_BUNDLE = '@coreloom-uml/code-extract/bundle'

/** Where this server's bundle is, built or not. */
export function codeExtractBundleFile(): string {
  return fileURLToPath(import.meta.resolve(CODE_EXTRACT_BUNDLE))
}

/** The bundle's path on this server; null when it was not built. */
export function codeExtractBundlePath(): string | null {
  try {
    const path = codeExtractBundleFile()
    return existsSync(path) ? path : null
  } catch {
    return null
  }
}
