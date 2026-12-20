import { REQUIREMENT_VERDICTS } from '@coreloom-uml/llm'
import { latestReadyCodeMap } from '#app/code-maps/services/code-conformance'
import { RequirementLinkState } from '#app/requirement-verdicts/constants/requirement-code-links'
import { RequirementVerdictResolution } from '#app/requirement-verdicts/constants/requirement-reviews'
import RequirementCodeLink from '#app/requirement-verdicts/models/requirement-code-link'
import RequirementVerdict from '#app/requirement-verdicts/models/requirement-verdict'
import { type LinkNode, readLinkableMap } from '#app/requirement-verdicts/services/linkable-nodes'
import { serializeVerdict } from '#app/requirement-verdicts/services/requirement-verdicts'
import type {
  MatchedNodeOutput,
  RequirementStatusCountsOutput,
  RequirementStatusItemOutput,
  RequirementStatusOutput,
  RequirementsForPathsOutput,
} from '#app/requirement-verdicts/validators/requirement-status-output'
import Requirement from '#app/requirements/models/requirement'

/*
 * Where a project's requirements stand, read from the stored verdicts only: no verdict is
 * computed here and no model is called. For CI (`coreloom-uml check --requirements`) and coding
 * agents (MCP `list_requirement_status`, `requirements_for_paths`). A verdict's comment and
 * missing items are the owner's model's text, which the repository's author may have steered:
 * readers treat them as data.
 */

/** Graph kinds whose path is a folder: a path asked under it is code it stands for. */
const FOLDER_KINDS: ReadonlySet<string> = new Set(['domain', 'module'])

/** Each requirement of the project (those that must hold first), with its latest verdict. */
async function statusItems(projectId: number): Promise<RequirementStatusItemOutput[]> {
  // A project holds at most `REQUIREMENT_LIMITS.perProject`: the list is whole. `must` sorts before
  // `should` alphabetically, so `priority asc` puts the requirements that must hold first.
  const [requirements, verdicts] = await Promise.all([
    Requirement.query().where('projectId', projectId).orderBy('priority', 'asc').orderBy('id'),
    RequirementVerdict.query().where('projectId', projectId),
  ])
  const verdictOf = new Map(verdicts.map((verdict) => [verdict.requirementId, verdict]))
  return requirements.map((requirement) => {
    const verdict = verdictOf.get(requirement.id)
    return {
      id: requirement.id,
      statement: requirement.statement,
      measure: requirement.measure,
      category: requirement.category,
      priority: requirement.priority,
      verdict: verdict ? serializeVerdict(verdict) : null,
    }
  })
}

/** How many requirements stand where. Pure. */
export function statusCounts(
  items: readonly RequirementStatusItemOutput[],
): RequirementStatusCountsOutput {
  const verdicts = Object.fromEntries(REQUIREMENT_VERDICTS.map((value) => [value, 0])) as Record<
    (typeof REQUIREMENT_VERDICTS)[number],
    number
  >
  let noVerdict = 0
  let stale = 0
  let dismissed = 0
  for (const { verdict } of items) {
    if (!verdict) {
      noVerdict += 1
      continue
    }
    verdicts[verdict.verdict] += 1
    if (verdict.stale) stale += 1
    if (verdict.resolution === RequirementVerdictResolution.Dismissed) dismissed += 1
  }
  return { requirements: items.length, verdicts, noVerdict, stale, dismissed }
}

/** Every requirement of the project with its latest stored verdict, and the counts. */
export async function requirementStatus(projectId: number): Promise<RequirementStatusOutput> {
  const requirements = await statusItems(projectId)
  return { project: { id: projectId }, requirements, counts: statusCounts(requirements) }
}

/** A path asked, without its trailing slash (a folder may be written either way). */
export function normalizedPath(path: string): string {
  return path.endsWith('/') ? path.slice(0, -1) : path
}

/**
 * Whether a linked node lives where one of `paths` points: its path is one of them or under one
 * of them, or the node is a folder (a business or folder module) that holds one of them. Pure.
 */
export function nodeUnder(node: { kind: string; path?: string }, paths: readonly string[]) {
  const { path } = node
  if (path === undefined) return false
  return paths.some(
    (asked) =>
      path === asked ||
      path.startsWith(`${asked}/`) ||
      (FOLDER_KINDS.has(node.kind) && asked.startsWith(`${path}/`)),
  )
}

/**
 * The requirements whose confirmed, non-orphaned code links resolve, in the project's newest
 * ready map, to a node that lives where one of `paths` points (`nodeUnder`), each with its latest
 * verdict and the nodes matched. Nodes are resolved as the links' list resolves them
 * (`readLinkableMap`), from structure only. A project with no such link answers an empty list
 * without reading any map. With links, `no_map` (no ready map) and `no_graph` (its graph cannot be
 * built) say the paths could not be resolved: never an empty list, which would read as "no
 * requirement here".
 */
export async function requirementsForPaths(
  projectId: number,
  paths: readonly string[],
): Promise<RequirementsForPathsOutput | 'no_map' | 'no_graph'> {
  const links = await RequirementCodeLink.query()
    .where('projectId', projectId)
    .where('state', RequirementLinkState.Confirmed)
    .whereNull('orphanedAt')
    .orderBy('id')
  if (links.length === 0) return { project: { id: projectId }, codeMapId: null, requirements: [] }
  const latest = await latestReadyCodeMap(projectId)
  if (!latest) return 'no_map'
  const read = await readLinkableMap(latest)
  if (read === 'no_graph') return 'no_graph'
  const nodes: ReadonlyMap<string, LinkNode> = read.nodes
  const asked = [...new Set(paths.map(normalizedPath))]
  const matched = new Map<number, MatchedNodeOutput[]>()
  for (const link of links) {
    const node = nodes.get(link.codeKey)
    if (!node?.path || !nodeUnder(node, asked)) continue
    const list = matched.get(link.requirementId) ?? []
    list.push({ codeKey: link.codeKey, kind: node.kind, name: node.name, path: node.path })
    matched.set(link.requirementId, list)
  }
  const requirements = matched.size
    ? (await statusItems(projectId)).flatMap((item) => {
        const found = matched.get(item.id)
        return found ? [{ ...item, nodes: found }] : []
      })
    : []
  return { project: { id: projectId }, codeMapId: latest.id, requirements }
}
