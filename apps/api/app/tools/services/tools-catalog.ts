import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { AgentTool } from '@coreloom-uml/catalog'
import { DateTime } from 'luxon'
import { stoppableFetch } from '#app/queue-jobs/services/job-stop'
import {
  RegistryStatus,
  TOOL_REASON_MAX_LENGTH,
  TOOL_REGISTRY,
  ToolVersionStatus,
} from '#app/tools/constants/tool'
import CatalogTool from '#app/tools/models/catalog-tool'
import ToolVersion from '#app/tools/models/tool-version'
import {
  oneLine,
  type RegistryEntry,
  readRegistryEntry,
  registryPageSchema,
} from '#app/tools/services/registry-server'
import type User from '#app/users/models/user'

/*
 * The tool catalog: what the weekly read of the official MCP registry keeps, and what the admin
 * decides about it. Only `RefreshToolsJob` and `node ace tools:refresh` call the registry; no
 * request handler does.
 */

export type ToolRefreshReport = {
  /** The changes asked for since then, or null for the whole registry. */
  since: string | null
  pages: number
  /** Entries the registry answered, and those that did not read as one. */
  read: number
  unreadable: number
  /** Servers whose latest version was kept, new ones among them. */
  servers: number
  created: number
  /** Versions seen for the first time, and those of them no coding tool can start. */
  versions: number
  unsupported: number
  /** Versions no longer the latest and never approved, deleted. */
  pruned: number
}

export type RefreshOptions = {
  fetch?: typeof fetch
  onProgress?: (message: string) => void
  /** Checked between two steps: once aborted, the run throws and stores nothing more. */
  signal?: AbortSignal
}

/**
 * Reads the registry, the changes since the last complete read (an hour of overlap) or all of it
 * the first time, and keeps the latest version of every server: its row is created or updated,
 * and a version not seen before is added `pending`, with the tool it becomes or why it cannot
 * become one. Nothing is approved here. Each read is a row of `tool_registry_reads`, complete only
 * when the last page was read, so a read cut short is read again from the same point.
 */
export async function refreshToolCatalog(options: RefreshOptions = {}): Promise<ToolRefreshReport> {
  const fetchFn = options.signal
    ? stoppableFetch(options.fetch ?? fetch, options.signal)
    : (options.fetch ?? fetch)
  const last = await db
    .from('tool_registry_reads')
    .where('complete', true)
    .orderBy('started_at', 'desc')
    .first()
  const since = last
    ? DateTime.fromJSDate(new Date(last.started_at)).minus({
        minutes: TOOL_REGISTRY.overlapMinutes,
      })
    : null
  const [read] = await db
    .table('tool_registry_reads')
    .insert({ started_at: new Date(), since: since?.toJSDate() ?? null, complete: false })
    .returning('id')
  const readId = typeof read === 'object' ? read.id : read

  const report: ToolRefreshReport = {
    since: since?.toISO() ?? null,
    pages: 0,
    read: 0,
    unreadable: 0,
    servers: 0,
    created: 0,
    versions: 0,
    unsupported: 0,
    pruned: 0,
  }
  try {
    let cursor: string | undefined
    do {
      const page = await readPage(fetchFn, since, cursor)
      report.pages += 1
      report.read += page.servers.length
      const entries: RegistryEntry[] = []
      for (const raw of page.servers) {
        const entry = readRegistryEntry(raw)
        if (entry === null) report.unreadable += 1
        else if (entry.isLatest) entries.push(entry)
      }
      await storeEntries(entries, report)
      cursor = page.metadata?.nextCursor || undefined
      if (report.pages % 20 === 0) {
        options.onProgress?.(`${report.pages} pages, ${report.servers} servers kept`)
      }
      if (cursor && report.pages >= TOOL_REGISTRY.maxPages) {
        throw new Error(`The MCP registry has more than ${TOOL_REGISTRY.maxPages} pages`)
      }
    } while (cursor)

    report.pruned = await pruneVersions()
    await db
      .from('tool_registry_reads')
      .where('id', readId)
      .update({ finished_at: new Date(), complete: true, report: JSON.stringify(report) })
    return report
  } catch (error) {
    await db
      .from('tool_registry_reads')
      .where('id', readId)
      .update({
        finished_at: new Date(),
        report: JSON.stringify(report),
        error: oneLine(error instanceof Error ? error.message : String(error), 500),
      })
    throw error
  }
}

async function readPage(fetchFn: typeof fetch, since: DateTime | null, cursor?: string) {
  const url = new URL('/v0.1/servers', TOOL_REGISTRY.url)
  url.searchParams.set('limit', String(TOOL_REGISTRY.pageSize))
  // With `updated_since`, every version changed since then: only the latest ones are kept.
  if (since) url.searchParams.set('updated_since', since.toUTC().toISO() ?? '')
  else url.searchParams.set('version', 'latest')
  if (cursor) url.searchParams.set('cursor', cursor)

  const response = await fetchFn(url, {
    headers: { accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(TOOL_REGISTRY.timeoutMs),
  })
  if (!response.ok) throw new Error(`The MCP registry answered ${response.status}`)
  const parsed = registryPageSchema.safeParse(await response.json())
  if (!parsed.success) throw new Error('The MCP registry answered a page that does not read')
  return parsed.data
}

/** One page's latest versions: the servers upserted, the new versions added `pending`. */
async function storeEntries(entries: RegistryEntry[], report: ToolRefreshReport) {
  // The same server twice in a page (two versions marked latest) keeps the last one.
  const byName = new Map(entries.map((entry) => [entry.registryName, entry]))
  if (byName.size === 0) return
  const now = new Date()

  await db.transaction(async (trx) => {
    const rows = await trx
      .table('tools')
      .insert(
        [...byName.values()].map((entry) => ({
          registry_name: entry.registryName,
          title: entry.title,
          description: entry.description,
          website_url: entry.websiteUrl,
          repository_url: entry.repositoryUrl,
          registry_status: entry.registryStatus,
          latest_version: entry.version,
          registry_updated_at: entry.updatedAt,
          created_at: now,
          updated_at: now,
        })),
      )
      .onConflict('registry_name')
      .merge([
        'title',
        'description',
        'website_url',
        'repository_url',
        'registry_status',
        'latest_version',
        'registry_updated_at',
        'updated_at',
      ])
      // `xmax` is 0 only on a row this statement inserted.
      .returning(['id', 'registry_name', 'xmax'])

    report.servers += rows.length
    report.created += rows.filter((row: { xmax: string | number }) => Number(row.xmax) === 0).length

    const versions = rows.map((row: { id: number; registry_name: string }) => {
      const entry = byName.get(row.registry_name) as RegistryEntry
      const converted = entry.converted
      return {
        tool_id: row.id,
        version: entry.version,
        definition: 'tool' in converted ? JSON.stringify(converted.tool) : null,
        problem: 'problem' in converted ? converted.problem : null,
        status: ToolVersionStatus.Pending,
        created_at: now,
        updated_at: now,
      }
    })
    const added = await trx
      .table('tool_versions')
      .insert(versions)
      .onConflict(['tool_id', 'version'])
      .ignore()
      .returning(['problem'])
    report.versions += added.length
    report.unsupported += added.filter((row: { problem: string | null }) => row.problem).length
  })
}

/** Deletes the versions that are not the latest and were never approved. */
async function pruneVersions(): Promise<number> {
  const result = await db.rawQuery(
    `delete from tool_versions
      using tools
      where tools.id = tool_versions.tool_id
        and tool_versions.status <> ?
        and tool_versions.version <> tools.latest_version`,
    [ToolVersionStatus.Approved],
  )
  return result.rowCount ?? 0
}

export function renderToolReport(report: ToolRefreshReport): string {
  const scope = report.since ? `changes since ${report.since}` : 'the whole registry'
  return (
    `${scope}: ${report.read} entries on ${report.pages} pages (${report.unreadable} unreadable), ` +
    `${report.servers} servers kept (${report.created} new), ${report.versions} new versions ` +
    `(${report.unsupported} unsupported), ${report.pruned} old versions pruned`
  )
}

/**
 * The SQL that keeps a catalog tool attachable: not blocked, active in the registry, with an
 * approved version that became a tool.
 */
export const ATTACHABLE_SQL = `tools.blocked = false and tools.registry_status = '${RegistryStatus.Active}'
  and exists (select 1 from tool_versions v where v.tool_id = tools.id
    and v.status = '${ToolVersionStatus.Approved}' and v.definition is not null)`

/** The newest approved version of a tool, null when it has none. */
export function approvedVersionOf(toolId: number, client?: TransactionClientContract) {
  return ToolVersion.query({ client })
    .where('toolId', toolId)
    .where('status', ToolVersionStatus.Approved)
    .whereNotNull('definition')
    .orderBy('id', 'desc')
    .first()
}

/**
 * What an owner attaches from the catalog: the newest approved version of a tool still
 * attachable, or null.
 */
export async function attachableTool(
  toolId: number,
  client?: TransactionClientContract,
): Promise<{ tool: CatalogTool; version: ToolVersion & { definition: AgentTool } } | null> {
  const tool = await CatalogTool.query({ client })
    .where('id', toolId)
    .whereRaw(ATTACHABLE_SQL)
    .first()
  if (!tool) return null
  const version = await approvedVersionOf(tool.id, client)
  if (!version?.definition) return null
  return { tool, version: version as ToolVersion & { definition: AgentTool } }
}

/** Blocks a tool with why, or lets it be attached again; false when there is no such tool. */
export async function setToolBlocked(
  where: { id: number } | { registryName: string },
  blocked: boolean,
  reason?: string | null,
): Promise<boolean> {
  const tool = await CatalogTool.query()
    .where('id' in where ? 'id' : 'registryName', 'id' in where ? where.id : where.registryName)
    .first()
  if (!tool) return false
  tool.blocked = blocked
  tool.blockedReason = blocked ? oneLine(reason, TOOL_REASON_MAX_LENGTH) : null
  await tool.save()
  return true
}

export type ReviewOutcome =
  | { notFound: true }
  /** A version that became no tool cannot be approved. */
  | { unsupported: string }
  | { version: ToolVersion }

/**
 * Approves or rejects one version, with an optional reason. An approved version is what owners
 * attach from then on (the newest approved one); the tools already attached keep theirs.
 */
export async function reviewToolVersion(
  versionId: number,
  status: typeof ToolVersionStatus.Approved | typeof ToolVersionStatus.Rejected,
  reviewer: User | null,
  reason?: string | null,
): Promise<ReviewOutcome> {
  const version = await ToolVersion.find(versionId)
  if (!version) return { notFound: true }
  if (status === ToolVersionStatus.Approved && version.definition === null) {
    return { unsupported: version.problem ?? 'This version is not a tool' }
  }
  version.status = status
  version.reviewReason = oneLine(reason, TOOL_REASON_MAX_LENGTH)
  version.reviewedBy = reviewer?.id ?? null
  version.reviewedAt = DateTime.now()
  await version.save()
  return { version }
}

/** The latest version of a tool by its registry name (what the commands act on). */
export async function latestVersionByName(registryName: string) {
  const tool = await CatalogTool.findBy('registryName', registryName)
  if (!tool) return null
  const version = await ToolVersion.query()
    .where('toolId', tool.id)
    .where('version', tool.latestVersion)
    .first()
  return version ? { tool, version } : null
}
