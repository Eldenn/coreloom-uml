/**
 * The tool catalog: MCP servers read from the official MCP registry, which an admin approves
 * version by version before an agent convention may attach one (`app/tools/`).
 */

/** Where the registry's `_meta` says a server stands. */
export const RegistryStatus = {
  Active: 'active',
  Deprecated: 'deprecated',
  Deleted: 'deleted',
} as const

export type RegistryStatus = (typeof RegistryStatus)[keyof typeof RegistryStatus]

/** An admin's review of one version of a catalog tool. A new version is always `pending`. */
export const ToolVersionStatus = {
  Pending: 'pending',
  Approved: 'approved',
  Rejected: 'rejected',
} as const

export type ToolVersionStatus = (typeof ToolVersionStatus)[keyof typeof ToolVersionStatus]

/** What the admin reviews a version to: never back to pending. */
export const TOOL_REVIEW_STATUSES = [
  ToolVersionStatus.Approved,
  ToolVersionStatus.Rejected,
] as const

/**
 * Where a catalog tool stands, as the admin filters it: `attachable` (an approved version, not
 * blocked, active in the registry), `pending` (its latest version waits for a review),
 * `unsupported` (its latest version cannot be started by the coding tools as Coreloom UML renders
 * them), `rejected` (its latest version was rejected) and `blocked`.
 */
export const ToolState = {
  Attachable: 'attachable',
  Pending: 'pending',
  Unsupported: 'unsupported',
  Rejected: 'rejected',
  Blocked: 'blocked',
} as const

export type ToolState = (typeof ToolState)[keyof typeof ToolState]

export const TOOL_STATES = Object.values(ToolState) as readonly ToolState[]

/** Longest reason kept for a blocked tool or a review. */
export const TOOL_REASON_MAX_LENGTH = 300

/** Longest registry description kept. */
export const TOOL_DESCRIPTION_MAX_LENGTH = 1000

/** The official MCP registry and how much of it one read takes. */
export const TOOL_REGISTRY = {
  url: 'https://registry.modelcontextprotocol.io',
  pageSize: 100,
  /** Far above the registry's size (about 840 pages on 2026-12-06): a read past it fails. */
  maxPages: 2000,
  timeoutMs: 30_000,
  /** How far before the last complete read's start the next one asks for changes. */
  overlapMinutes: 60,
} as const

/** The weekly read of the registry: its scheduler key and when it runs (Monday, 07:00 UTC). */
export const TOOLS_REFRESH_SCHEDULE = { key: 'tools-refresh', pattern: '0 7 * * 1' } as const

/** How long a read the admin asked for keeps others from being asked (`tools-refresh-lock.ts`). */
export const TOOLS_REFRESH_LOCK_SECONDS = 30 * 60
