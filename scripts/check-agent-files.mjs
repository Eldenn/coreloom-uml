#!/usr/bin/env node
/**
 * Fail when a coding-agent instruction or settings file is tracked by git.
 * They stay out of this repository, but for the files
 * Coreloom UML generates for it, which its manifest lists.
 * `packages/catalog` is exempt because it holds the templates the product
 * generates for its users (product data, not files this repository uses).
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

/** File names that a coding agent reads as its own instructions or settings. */
const FORBIDDEN_FILE_NAMES = new Set([
  'CLAUDE.md',
  'CLAUDE.local.md',
  'GEMINI.md',
  '.cursorrules',
  '.windsurfrules',
  '.clinerules',
  'copilot-instructions.md',
])

/** Folders that hold a coding agent's instructions, settings or plans. */
const FORBIDDEN_DIRECTORIES = new Set([
  '.claude',
  '.cursor',
  '.gemini',
  '.windsurf',
  '.codex',
  '.clinerules',
])

/** Paths where these names are product data. */
const EXEMPT_PREFIXES = ['packages/catalog/']

/** The generated files, listed by the manifest the Coreloom UML CLI writes. */
const manifestFile = ['.coreloom/uml.json', '.coreloom-uml.json'].find((path) =>
  existsSync(new URL(`../${path}`, import.meta.url)),
)
if (!manifestFile) throw new Error('The manifest of Coreloom UML is missing.')
const manifest = JSON.parse(readFileSync(new URL(`../${manifestFile}`, import.meta.url), 'utf8'))
const GENERATED_FILES = new Set(manifest.files.map((file) => file.path))

const tracked = execFileSync('git', ['ls-files', '-z'], { stdio: ['ignore', 'pipe', 'inherit'] })
  .toString('utf8')
  .split('\0')
  .filter(Boolean)

const offending = tracked.filter((path) => {
  if (EXEMPT_PREFIXES.some((prefix) => path.startsWith(prefix))) return false
  if (GENERATED_FILES.has(path)) return false
  const segments = path.split('/')
  const name = segments.at(-1)
  return (
    FORBIDDEN_FILE_NAMES.has(name) ||
    segments.slice(0, -1).some((segment) => FORBIDDEN_DIRECTORIES.has(segment))
  )
})

if (offending.length > 0) {
  console.error(`Coding-agent files must not be committed unless ${manifestFile} lists them:`)
  for (const path of offending) console.error(`  ${path}`)
  process.exit(1)
}

console.log(`No unlisted coding-agent files tracked (${tracked.length} files checked).`)
