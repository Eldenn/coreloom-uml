import { chmod, mkdir, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { DEVCONTAINER_FILE, SKILL_FOLDERS } from '@coreloom-uml/catalog'
import {
  describeSource,
  type FetchLike,
  type Generation,
  ProjectRequired,
  type Source,
} from './api.ts'
import { connectContainer } from './container-access.ts'
import { lineDiff } from './diff.ts'
import { CliError, ExitCode } from './errors.ts'
import type { Io } from './io.ts'
import { type ApiConnection, latestFor } from './latest.ts'
import {
  findManifestFile,
  findOlderCli,
  LEGACY_MANIFEST_FILE,
  MANIFEST_FILE,
  MANIFEST_FILE_SINCE,
  type Manifest,
  type ManifestFile,
  readManifest,
  writeManifest,
} from './manifest.ts'
import { resolveSafePath } from './paths.ts'
import {
  ChangeAction,
  type FileChange,
  isCjs,
  isHook,
  isJson,
  isSettings,
  isShell,
  isYaml,
  needsConfirmation,
  planPull,
} from './plan.ts'
import { type CommandRunner, runCommand } from './run-command.ts'
import { requireApiKey, resolveApiUrl } from './settings.ts'
import { skillsAdd } from './skills-add.ts'

export type PullOptions = {
  cwd: string
  io: Io
  apiUrl?: string
  /** The configuration's id (in its page URL). */
  config?: string
  /** The id of the project whose files are wanted, instead of `config`. */
  project?: string
  dryRun?: boolean
  yes?: boolean
  force?: boolean
  env?: NodeJS.ProcessEnv
  fetch?: FetchLike
  /** Starts Docker and the browser (swapped in tests). */
  run?: CommandRunner
}

export function parseId(raw: string, what: string): number {
  const id = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(id) || id < 1) {
    throw new CliError(`Invalid ${what} id: ${raw} (a positive whole number is expected).`)
  }
  return id
}

/** `--config`, else `--project`; undefined to follow the manifest. */
function namedSource(options: PullOptions, manifest: Manifest | null): Source | undefined {
  if (options.config && options.project) {
    throw new CliError('Pass --config or --project, not both.')
  }
  if (options.config) return { configId: parseId(options.config, 'configuration') }
  if (options.project) return { projectId: parseId(options.project, 'project') }
  if (manifest) return undefined
  throw new CliError(
    'No configuration yet: run "coreloom-uml init" to pick one, or pass --config <id> ' +
      '(the id is in the agent conventions page URL).',
  )
}

/**
 * Both ids of what was pulled, as far as the API says: `mcp run` names the conventions, and the
 * next pull asks by project, which may follow others since the last one.
 */
function followedBy(source: Source | null, generation: Generation): Source {
  const configId =
    generation.agentConfigId ?? (source && 'configId' in source ? source.configId : null)
  const projectId = generation.projectId ?? source?.projectId
  const project = projectId === undefined ? null : { projectId }
  if (configId !== null) return { configId, ...project }
  if (project) return project
  throw new CliError('The API did not say which agent conventions these files belong to.')
}

/**
 * The latest generation to write, and what the manifest names from now on: when nothing says which
 * of the projects that follow the configuration this repository is, a terminal is asked.
 */
async function latest(
  io: Io,
  named: Source | undefined,
  manifest: Manifest | null,
  connection: ApiConnection,
): Promise<{ followed: Source; generation: Generation }> {
  const from = async (source: Source | undefined) => {
    const generation = await latestFor(connection, manifest, source)
    return { followed: followedBy(source ?? manifest, generation), generation }
  }
  try {
    return await from(named)
  } catch (error) {
    if (!(error instanceof ProjectRequired) || !io.interactive) throw error
    const chosen = await io.select(
      'Several projects can follow these agent conventions. Which one is this repository?',
      error.projects.map(({ id, name }) => ({ value: String(id), label: name, hint: `#${id}` })),
    )
    if (!chosen) throw error
    return from({ projectId: Number(chosen) })
  }
}

function describe(change: FileChange): string {
  const edited = change.edited ? ' (edited by hand)' : ''
  // In a JSON settings file the CLI owns entries, not a block; a role file it owns whole.
  const what = isJson(change.path) ? 'keys ' : change.whole ? 'file ' : 'block'
  switch (change.action) {
    case ChangeAction.Create:
      return `create        ${change.path}`
    case ChangeAction.Append:
      return `add ${what} to  ${change.path} (the rest of the file is kept)`
    case ChangeAction.Update:
      return `update ${what}  ${change.path}${edited}`
    case ChangeAction.Unchanged:
      return `up to date    ${change.path}`
    case ChangeAction.Remove:
      return change.after === null
        ? `delete        ${change.path}${edited}`
        : `remove ${what}  ${change.path}${edited}`
  }
}

function showDiff(io: Io, change: FileChange) {
  io.log(`--- ${change.path}`)
  io.log(lineDiff(change.oldBlock ?? '', change.newBlock ?? ''))
}

async function apply(change: FileChange) {
  if (change.action === ChangeAction.Unchanged) return
  if (change.after === null) {
    await unlink(change.target)
    return
  }
  await mkdir(dirname(change.target), { recursive: true })
  await writeFile(change.target, change.after, 'utf8')
  // Git skips a hook that is not executable. Only the execute bits are added, on a path
  // `resolveSafePath` checked; where the file system has no such bit, this changes nothing.
  if (isHook(change.path)) {
    await chmod(change.target, ((await stat(change.target)).mode & 0o777) | 0o111)
  }
}

function printOutcome(io: Io, generation: Generation) {
  if (generation.recommendations.length > 0) {
    io.log('\nRecommendations:')
    for (const item of generation.recommendations) {
      io.log(`- [${item.target}] ${item.title}`)
      for (const line of item.body.split('\n')) io.log(`    ${line}`)
    }
  }
  // Links only, and only https ones: of these, `pull` installs only the skills the configuration holds.
  const skills = generation.skills.compatible.filter(
    (skill) =>
      !generation.skills.held.includes(skill.id as string) &&
      typeof skill.name === 'string' &&
      typeof skill.url === 'string' &&
      skill.url.startsWith('https://'),
  )
  if (skills.length > 0) {
    io.log('\nCompatible skills (third-party resources):')
    for (const skill of skills) {
      const id = typeof skill.id === 'string' && skill.id !== skill.name ? ` (${skill.id})` : ''
      io.log(`- ${skill.name}${id}: ${skill.url}`)
    }
    io.log(
      'Install one the admin read and approved with "coreloom-uml skills add <id> --target <tools>".',
    )
  }
}

/**
 * Installs the approved copy of each skill the configuration holds into the skills folders of the
 * tools it was rendered for, as `skills add` does (asking before it replaces a file). A skill
 * whose copy is no longer served is reported and the others still go in.
 */
async function installHeldSkills(
  options: PullOptions,
  apiUrl: string,
  generation: Generation,
): Promise<ExitCode> {
  if (generation.skills.held.length === 0) return ExitCode.Ok
  options.io.log('\nSkills this configuration holds:')
  const targets = generation.targets.filter((target) => target in SKILL_FOLDERS)
  let code: ExitCode = ExitCode.Ok
  const { copies } = generation.skills
  for (const slug of generation.skills.held) {
    // The copy the generation recorded, the one its page shows; none when it was not served then.
    const versionId = copies?.find((copy) => copy.slug === slug)?.versionId
    if (copies && !versionId) {
      options.io.warn(`  ${slug} not installed: it had no approved copy when this was generated.`)
      code = ExitCode.Error
      continue
    }
    try {
      const result = await skillsAdd({
        cwd: options.cwd,
        io: options.io,
        slugs: [slug],
        ...(versionId && { versions: { [slug]: versionId } }),
        apiUrl,
        targets,
        ...(options.dryRun && { dryRun: true }),
        ...(options.yes && { yes: true }),
        ...(options.env && { env: options.env }),
        ...(options.fetch && { fetch: options.fetch }),
      })
      if (result !== ExitCode.Ok) code = result
    } catch (error) {
      if (!(error instanceof CliError)) throw error
      options.io.warn(`  ${slug} not installed: ${error.message}`)
      code = ExitCode.Error
    }
  }
  return code
}

/** Writes the manifest in its folder, or where an older CLI the repository installs looks for it. */
async function placeManifest(
  cwd: string,
  manifest: Manifest,
  changes: readonly FileChange[],
  io: Io,
): Promise<void> {
  const before = await findManifestFile(cwd)
  const olderCli = await findOlderCli(
    cwd,
    changes.map(({ path }) => path),
  )
  if (olderCli) {
    await writeManifest(cwd, manifest, LEGACY_MANIFEST_FILE)
    io.log(
      `\n${LEGACY_MANIFEST_FILE} is not in ${MANIFEST_FILE} yet: ${olderCli} installs a CLI older than ` +
        `${MANIFEST_FILE_SINCE}. Generate the conventions again, or raise that version, then pull.`,
    )
    return
  }
  await writeManifest(cwd, manifest)
  if (before === LEGACY_MANIFEST_FILE) {
    io.log(`\n${LEGACY_MANIFEST_FILE} is now ${MANIFEST_FILE}: commit both changes.`)
  }
}

/**
 * `pull`: writes the configuration's latest generation into the repository at `cwd`, one managed block
 * per file. Returns the exit code.
 */
export async function pull(options: PullOptions): Promise<ExitCode> {
  const { cwd, io } = options
  const env = options.env ?? process.env
  const manifest = await readManifest(cwd)

  const named = namedSource(options, manifest)
  const apiUrl = await resolveApiUrl(options.apiUrl, manifest?.apiUrl, env)
  const apiKey = await requireApiKey(env, apiUrl)

  const { followed, generation } = await latest(io, named, manifest, {
    apiUrl,
    apiKey,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  })
  const changes = await planPull(cwd, generation, manifest)
  // Before anything is written: the files and their manifest go together.
  await resolveSafePath(cwd, MANIFEST_FILE)

  io.log(
    `Generation #${generation.id} (revision ${generation.revision}) of ${describeSource(followed)}:`,
  )
  for (const change of changes) io.log(`  ${describe(change)}`)

  if (options.dryRun) {
    for (const change of changes) {
      if (change.action !== ChangeAction.Unchanged) showDiff(io, change)
    }
    io.log('\nDry run: nothing written.')
    return installHeldSkills(options, apiUrl, generation)
  }

  const edited = changes.filter((change) => change.edited)
  if (options.yes && !options.force && edited.length > 0) {
    for (const change of edited) showDiff(io, change)
    io.warn(
      `\n${edited.length} block(s) edited by hand: nothing written. Move your edits outside the ` +
        'block, or pass --force to overwrite them.',
    )
    return ExitCode.EditedBlockKept
  }

  const pending = changes.filter(needsConfirmation)
  if (pending.length > 0 && !options.yes && !io.interactive) {
    throw new CliError(
      'Some changes need a confirmation and there is no terminal to ask in: run again with --yes ' +
        '(and --force to overwrite what was edited by hand), or with --dry-run to review them.',
    )
  }

  const skipped = new Set<FileChange>()
  if (!options.yes) {
    for (const change of pending) {
      if (change.edited || isSettings(change.path)) showDiff(io, change)
      const question = change.edited
        ? change.whole
          ? change.action === ChangeAction.Remove
            ? `${change.path}: delete this file? It was edited by hand.`
            : `${change.path}: replace the whole file? It was edited by hand, or not written by coreloom-uml.`
          : `${change.path}: overwrite what was edited by hand?`
        : isCjs(change.path)
          ? `${change.path}: write this configuration? It is code the tool that reads it runs.`
          : isShell(change.path)
            ? `${change.path}: write this script? It is code, run by whatever starts it.`
            : isHook(change.path)
              ? `${change.path}: write this hook? It is a script Git runs on every commit.`
              : isYaml(change.path)
                ? `${change.path}: write this workflow? It decides what your CI runs.`
                : isSettings(change.path)
                  ? `${change.path}: write these settings? They decide what the assistant may run.`
                  : `${change.path} exists without a managed block: add one at its end?`
      if (!(await io.confirm(question))) skipped.add(change)
    }
  }

  for (const change of changes) {
    if (!skipped.has(change)) await apply(change)
  }

  const previous = new Map(manifest?.files.map((file) => [file.path, file]))
  const files: ManifestFile[] = []
  for (const change of changes) {
    if (skipped.has(change)) {
      const kept = previous.get(change.path)
      if (kept) files.push(kept)
    } else if (change.blockHash) {
      files.push({
        path: change.path,
        blockHash: change.blockHash,
        ...(change.content !== undefined && { content: change.content }),
        ...(change.whole && { kind: 'role' as const }),
      })
    }
  }
  const next: Manifest = {
    apiUrl,
    ...followed,
    generationId: generation.id,
    revision: generation.revision,
    files,
  }
  await placeManifest(cwd, next, changes, io)

  const written = changes.filter(
    (change) => !skipped.has(change) && change.action !== ChangeAction.Unchanged,
  ).length
  io.log(`\n${written} file(s) written, ${skipped.size} left as they were.`)
  // The CLI never changes Git's configuration: it says the one line that turns the hooks on.
  if (
    changes.some(
      (change) =>
        !skipped.has(change) && change.action === ChangeAction.Create && isHook(change.path),
    )
  ) {
    io.log('Git runs these hooks once told to, in each clone: git config core.hooksPath .githooks')
  }
  printOutcome(io, generation)
  const skills = await installHeldSkills(options, apiUrl, generation)
  // Last: it may wait for the owner's answer in the browser.
  if (![...skipped].some((change) => change.path === DEVCONTAINER_FILE)) {
    await connectContainer({
      io,
      env,
      generation,
      apiUrl,
      named: Boolean(options.apiUrl?.trim()),
      ask: io.interactive && !options.yes,
      run: options.run ?? runCommand,
      ...(options.fetch && { fetch: options.fetch }),
    })
  }

  const keptEdited = [...skipped].some((change) => change.edited)
  if (skills !== ExitCode.Ok) return skills
  return keptEdited ? ExitCode.EditedBlockKept : ExitCode.Ok
}
