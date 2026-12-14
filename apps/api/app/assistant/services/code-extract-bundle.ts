import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { repositoryTemplateName } from '#app/assistant/constants/repository'

/**
 * The extractor's bundle as this server holds it (`packages/code-extract`, built into
 * `dist/code-extract.mjs` with the API's image, see `apps/api/Dockerfile`, by turbo before `dev`
 * and `queue:work`, or by `pnpm --filter @coreloom-uml/code-extract build`): the file
 * `RepositorySandbox.ensureTemplate` copies into the repository template, to
 * `REPOSITORY_TEMPLATE.extractorPath`. The API never runs it: only a repository sandbox does
 * (`EXTRACT`).
 */
export const CODE_EXTRACT_BUNDLE = '@coreloom-uml/code-extract/bundle'

/** What `ensureTemplate` throws when the bundle was not built. */
export const MISSING_BUNDLE =
  'The extractor bundle is not built: run `pnpm --filter @coreloom-uml/code-extract build`.'

export type CodeExtractBundle = {
  /** The folder holding it: the template build's file context (`fileContextPath`). */
  folder: string
  /** Its name in that folder: what the template copies. */
  file: string
  sha256: string
  /** The repository template holding this bundle (`repositoryTemplateName`). */
  templateName: string
}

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

/**
 * The bundle, its hash and the template that holds it; null when it was not built. Read again on
 * each call (under a megabyte, hashed in milliseconds), so a rebuilt bundle names a new template.
 */
export function codeExtractBundle(): CodeExtractBundle | null {
  const path = codeExtractBundlePath()
  if (!path) return null
  const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex')
  return {
    folder: dirname(path),
    file: basename(path),
    sha256,
    templateName: repositoryTemplateName(sha256),
  }
}
