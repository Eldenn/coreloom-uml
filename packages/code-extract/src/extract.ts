import {
  CODE_MAP_LIMITS,
  CODE_MAP_VERSION,
  type CodeMap,
  cleanName,
  importGraphify,
  type PathFilter,
  parseCodeMap,
  toCodeMapV1,
} from '@coreloom-uml/codemap'
import { readUsages, readValidators } from './adonis/code.ts'
import { isMigrationPath, readMigration } from './adonis/migrations.ts'
import { isGeneratedSchema, readModels } from './adonis/models.ts'
import { readNamedMiddleware, readRoutes } from './adonis/routes.ts'
import { readDataAccess } from './data-access.ts'
import { emptyFacts, type FileFacts } from './facts.ts'
import { ALL_FRAMEWORKS, type Framework } from './frameworks.ts'
import { EXTRACT_LIMITS, type ExtractLimits } from './limits.ts'
import { type LinkCounts, linkFacts, type ReadFile } from './link.ts'
import { MapBuilder } from './merge.ts'
import { readNestApp } from './nest/app.ts'
import { readDtos } from './nest/dtos.ts'
import { readNestRoutes } from './nest/routes.ts'
import { parseSource, sourceLanguage } from './parse.ts'
import { isPrismaSchema, readPrismaSchema } from './prisma/schema.ts'
import { type ProjectLayout, readLayout } from './project.ts'
import { type Repository, readRepository, type SkipCounts } from './repository.ts'
import { readSymbols } from './symbols.ts'
import { walk } from './syntax.ts'
import { readEntities } from './typeorm/entities.ts'

/** This extractor, as it signs the maps it adds facts to. Raise `version` when its output changes. */
export const EXTRACTOR = { name: 'code-extract', version: '3' } as const

export type ExtractOptions = PathFilter & {
  limits?: ExtractLimits
  /**
   * The repository's layout, when the caller read it already (`readLayout` of the same files):
   * read once, never twice.
   */
  layout?: ProjectLayout
  /**
   * graphify's `graph.json`, already parsed: the base the facts are added to (through
   * `importGraphify`, with the repository's aliases and the same `exclude` / `include`). Without
   * it the map holds the readers' facts and the files they name only.
   */
  graph?: unknown
  /** Stripped from the start of graphify's absolute paths (`importGraphify`'s `root`). */
  graphRoot?: string
  repository?: string
  branch?: string
  commit?: string
  generatedAt?: string
}

export type ExtractStats = {
  /** Files parsed. */
  parsed: number
  /** Files read that could not be parsed: not valid code, or nested too deep. */
  unparsed: { syntax: number; depth: number }
  /** Files left unread (`readRepository`), or unparsed for want of time. */
  skipped: SkipCounts
  /** Files whose syntax tree was deeper than `syntaxDepth`: read up to it. */
  truncated: number
  /**
   * Routes left out: past `routesPerFile` in a file, or with a path longer than
   * `CODE_MAP_LIMITS.routePath`.
   */
  droppedRoutes: number
  /** Edges version 2 refuses, left out (`MapBuilder.build`). */
  droppedEdges: number
  found: LinkCounts
  /** What `importGraphify` dropped: graphify nodes of excluded paths, and of no place in a map. */
  graphSkipped: { nodes: number; edges: number }
  /** graphify nodes of excluded paths (`importGraphify`). */
  excluded: number
}

export type ExtractResult =
  | {
      ok: true
      map: CodeMap
      /** Whether the readers added a fact of version 2 (else `toCodeMapV1` converts the map). */
      added: boolean
      stats: ExtractStats
    }
  | { ok: false; problems: string[] }

/**
 * What the readers find in one file. `failure` says why a source file holds no facts: it is not
 * valid code (`syntax`), nests past the parser's stack (`depth`), or the readers were still on it
 * at `deadline` (`time`: its facts are dropped, the file counted as over the limit). Only the
 * readers of `frameworks` (those its package declares, `ProjectLayout.frameworksOf`) run beside
 * the generic level (symbols and outside services); every reader when none is given.
 */
export function readFileFacts(
  path: string,
  text: string,
  limits: ExtractLimits = EXTRACT_LIMITS,
  deadline: number = Number.POSITIVE_INFINITY,
  frameworks: ReadonlySet<Framework> = ALL_FRAMEWORKS,
): { file: ReadFile; failure?: 'syntax' | 'depth' | 'time'; truncated: boolean } {
  if (isPrismaSchema(path)) {
    if (!frameworks.has('prisma')) return { file: { path, text }, truncated: false }
    const prisma = readPrismaSchema(text, limits, deadline)
    if (prisma === 'time') return { file: { path, text }, failure: 'time', truncated: false }
    return { file: { path, text, facts: { ...emptyFacts(), prisma } }, truncated: false }
  }
  if (sourceLanguage(path) === null) return { file: { path, text }, truncated: false }
  const parsed = parseSource(path, text)
  if (!parsed.ok) return { file: { path, text }, failure: parsed.reason, truncated: false }
  const { program } = parsed
  const bounds = { depth: limits.syntaxDepth, deadline }
  // One walk to learn whether the tree goes deeper than the readers look.
  const { truncated, expired } = walk(program, bounds, () => undefined)
  if (expired) return { file: { path, text }, failure: 'time', truncated }
  const symbols = readSymbols(program)
  const facts: FileFacts = emptyFacts()
  // What these readers find is recognised by its import (`@vinejs/vine`, `class-validator`,
  // `typeorm`), never by its name alone: they run on every package, so the validators and the
  // entities of a shared library are found whatever its manifest declares.
  facts.validators = readValidators(symbols)
  const dtos = readDtos(symbols, limits)
  facts.validators.push(...dtos.validators)
  facts.enumRefs = dtos.enumRefs
  facts.entities = readEntities(symbols, limits)
  // The structural readers (routes, migrations, models, an application's own facts) read
  // conventions a decoy could imitate: only where the package declares their framework.
  const usages = readUsages(program, symbols, bounds)
  if (frameworks.has('adonis')) {
    const routes = readRoutes(program, symbols, limits)
    facts.routes = routes.routes
    facts.droppedRoutes = routes.dropped
    facts.namedMiddleware = readNamedMiddleware(program, symbols)
    if (isMigrationPath(path)) facts.migration = readMigration(program, bounds)
    if (!isGeneratedSchema(path)) facts.models = readModels(symbols, limits)
    facts.usages = usages
  } else {
    // Without AdonisJS, a job's `dispatch` and a `validateUsing` are not what they read as.
    facts.usages = usages.filter((usage) => usage.kind === 'call')
  }
  if (frameworks.has('nestjs')) {
    const routes = readNestRoutes(symbols, limits)
    facts.routes.push(...routes.routes)
    facts.droppedRoutes += routes.dropped
    const app = readNestApp(program, symbols, bounds, limits)
    facts.nest = app.facts
    facts.usages.push(...app.enqueues)
  }
  // Lucid and Prisma calls only where the package declares them; TypeORM's by their imports.
  facts.dataAccess = readDataAccess(program, symbols, bounds, frameworks, limits)
  // A walk stopped at the deadline read part of the file: none of it is kept.
  if (Date.now() > deadline) return { file: { path, text }, failure: 'time', truncated }
  return { file: { path, text, symbols, facts }, truncated }
}

function emptyMap(): CodeMap {
  return {
    header: { version: CODE_MAP_VERSION, extractor: { ...EXTRACTOR }, nodeCount: 0, edgeCount: 0 },
    nodes: [],
    edges: [],
  }
}

/**
 * Turns the files read from a repository (and graphify's graph of it) into one map of format
 * version 2. Pure but for the clock: same files, same graph, same map.
 */
export function extractFromRepository(
  repository: Repository,
  options: ExtractOptions = {},
  deadline: number = Date.now() + (options.limits ?? EXTRACT_LIMITS).totalMs,
): ExtractResult {
  const limits = options.limits ?? EXTRACT_LIMITS
  const filter: PathFilter = {
    ...(options.exclude ? { exclude: options.exclude } : {}),
    ...(options.include ? { include: options.include } : {}),
  }
  const layout = options.layout ?? readLayout(repository.files, limits)
  let base = emptyMap()
  let excluded = 0
  let graphSkipped = { nodes: 0, edges: 0 }
  if (options.graph !== undefined) {
    const imported = importGraphify(options.graph, {
      ...filter,
      aliases: { aliases: layout.aliases, dependencies: layout.dependencies },
      ...(options.graphRoot ? { root: options.graphRoot } : {}),
    })
    if (!imported.ok) return imported
    base = imported.map
    excluded = imported.excluded
    graphSkipped = imported.skipped
  }

  const skipped = { ...repository.skipped }
  const unparsed = { syntax: 0, depth: 0 }
  let parsed = 0
  let truncated = 0
  let droppedRoutes = 0
  const files: ReadFile[] = []
  for (const { path, text } of repository.files) {
    const readable = sourceLanguage(path) !== null || isPrismaSchema(path)
    if (readable && Date.now() > deadline) {
      skipped.overLimit += 1
      files.push({ path, text })
      continue
    }
    const read = readFileFacts(path, text, limits, deadline, layout.frameworksOf(path))
    files.push(read.file)
    if (read.failure === 'time') skipped.overLimit += 1
    else if (read.failure) unparsed[read.failure] += 1
    else if (read.file.symbols) parsed += 1
    if (read.truncated) truncated += 1
    droppedRoutes += read.file.facts?.droppedRoutes ?? 0
  }

  const builder = new MapBuilder(base)
  const linked = linkFacts(builder, layout, files, { hashMinBytes: limits.hashMinBytes, deadline })
  const found = linked.counts
  skipped.overLimit += linked.unlinked
  const built = builder.build({ extractor: base.header.extractor, ...pick(base.header, options) })
  const { dropped } = built
  // Signed by both only when the readers added something: graphify's map alone stays its own.
  const added = toCodeMapV1(built.map) === null
  const graphifyVersion =
    base.header.extractor.name === 'graphify' ? base.header.extractor.version : null
  const map: CodeMap = added
    ? {
        ...built.map,
        header: {
          ...built.map.header,
          extractor: graphifyVersion
            ? {
                name: `graphify+${EXTRACTOR.name}`,
                version: cleanName(`${graphifyVersion}+${EXTRACTOR.version}`),
              }
            : { ...EXTRACTOR },
        },
      }
    : built.map
  if (map.nodes.length > CODE_MAP_LIMITS.nodes || map.edges.length > CODE_MAP_LIMITS.edges) {
    return {
      ok: false,
      problems: [
        `The map is over its limits: ${map.nodes.length} nodes, ${map.edges.length} edges.`,
      ],
    }
  }
  const checked = parseCodeMap(map)
  if (!checked.ok) return checked
  return {
    ok: true,
    map: checked.map,
    added,
    stats: {
      parsed,
      unparsed,
      skipped,
      truncated,
      droppedRoutes,
      droppedEdges: dropped,
      found,
      excluded,
      graphSkipped,
    },
  }
}

/** The header's labels: the options' first, then what graphify's map had. */
function pick(header: CodeMap['header'], options: ExtractOptions) {
  const repository = options.repository ?? header.repository
  const branch = options.branch ?? header.branch
  const commit = options.commit ?? header.commit
  const generatedAt = options.generatedAt ?? header.generatedAt
  return {
    ...(repository ? { repository } : {}),
    ...(branch ? { branch } : {}),
    ...(commit ? { commit } : {}),
    ...(generatedAt ? { generatedAt } : {}),
  }
}

/**
 * Reads the repository at `root` (`readRepository`: no link followed, nothing outside the root,
 * within `EXTRACT_LIMITS`) and extracts its map. Parses files, never imports or runs them.
 */
export async function extractCodeMap(
  root: string,
  options: ExtractOptions = {},
): Promise<ExtractResult> {
  const limits = options.limits ?? EXTRACT_LIMITS
  const deadline = Date.now() + limits.totalMs
  const filter: PathFilter = {
    ...(options.exclude ? { exclude: options.exclude } : {}),
    ...(options.include ? { include: options.include } : {}),
  }
  const repository = await readRepository(root, { filter, limits, deadline })
  return extractFromRepository(repository, options, deadline)
}
