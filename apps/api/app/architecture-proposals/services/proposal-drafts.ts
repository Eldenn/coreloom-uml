import type { CodeMap as CodeMapValue, CodeNode } from '@coreloom-uml/codemap'
import type {
  DraftModule,
  DraftOperation,
  DraftTextField,
  ProposalDraft,
  ProposalDraftsSource,
} from '@coreloom-uml/llm'
import { ProposalItemStatus } from '#app/architecture-proposals/constants/proposal'
import type ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import {
  editableFields,
  editItem,
  isUneditedText,
} from '#app/architecture-proposals/services/proposal-reviews'
import type Project from '#app/projects/models/project'

/**
 * Writes cleaned drafts through `editItem`, the path of `PATCH /proposal-items/:id`, each with
 * `onlyUnedited`: checked again under the item's lock, a text the owner wrote meanwhile is kept.
 * `drafted`: operations written; `kept`: texts left as the owner wrote them; `dropped`: drafts the
 * edit path refused (`invalid`, `nothing_to_edit`). An operation settled meanwhile counts in none.
 */
export async function writeDrafts(
  project: Project,
  drafts: readonly ProposalDraft[],
): Promise<{ drafted: number; kept: number; dropped: number }> {
  let drafted = 0
  let kept = 0
  let dropped = 0
  for (const { id, ...texts } of drafts) {
    const edited = await editItem(project, id, texts, { onlyUnedited: true })
    switch (edited.outcome) {
      case 'edited':
        drafted += 1
        kept += edited.kept.length
        break
      case 'kept':
        kept += edited.kept.length
        break
      case 'invalid':
      case 'nothing_to_edit':
        dropped += 1
        break
    }
  }
  return { drafted, kept, dropped }
}

/*
 * What "Draft the texts" sends the owner's model about a code proposal: its pending operations
 * that have a free text the owner may edit (a creation's label, description and technology; a
 * relation's technology), and the structure of the map's domains they concern (named by their
 * evidence, or by the `link_code` of the element they create): name, kind, folder, application,
 * a count of files, routes and tables. Never a file's content: the map holds none.
 */

type Domain = CodeNode & { path: string }

const within = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`)

/** The deepest domain whose folder holds `path`. */
function domainHolding(domains: readonly Domain[], path: string): Domain | undefined {
  let best: Domain | undefined
  for (const domain of domains) {
    if (within(path, domain.path) && domain.path.length > (best?.path.length ?? -1)) best = domain
  }
  return best
}

/** A domain as the prompt describes it: its structure, from the map's nodes and edges. */
function describeDomain(map: CodeMapValue, domain: Domain): DraftModule {
  const inside = new Set<string>()
  let files = 0
  let application: string | undefined
  let applicationDepth = -1
  for (const node of map.nodes) {
    if (node.kind === 'app') {
      const folder = node.path === undefined || node.path === '.' ? '' : node.path
      if (
        folder.length > applicationDepth &&
        (folder === '' || within(domain.path, folder)) &&
        folder !== domain.path
      ) {
        application = folder === '' ? '.' : folder
        applicationDepth = folder.length
      }
      continue
    }
    if (node.path === undefined || !within(node.path, domain.path)) continue
    if (node.kind === 'route' || node.kind === 'table' || node.kind === 'column') continue
    inside.add(node.key)
    if (node.kind === 'file') files += 1
  }
  const byKey = new Map(map.nodes.map((node) => [node.key, node]))
  const routes = new Set<string>()
  const tables = new Set<string>()
  for (const edge of map.edges) {
    if (!inside.has(edge.from)) continue
    const to = byKey.get(edge.to)
    if (edge.kind === 'serves' && to?.kind === 'route') routes.add(to.name)
    if ((edge.kind === 'reads' || edge.kind === 'writes') && to?.kind === 'table')
      tables.add(to.name)
  }
  return {
    key: domain.key,
    name: domain.name,
    kind: domain.kind,
    path: domain.path,
    ...(application !== undefined ? { application } : {}),
    files,
    routes: [...routes].sort(),
    tables: [...tables].sort(),
  }
}

/**
 * The pending operations whose texts can be drafted, each with the texts it may take: those the
 * owner may edit (`editableFields`) that are still as the source sent them, or empty
 * (`isUneditedText`); `kept` counts the texts left out because the owner wrote them.
 */
export function draftableItems(items: readonly ArchitectureProposalItem[]) {
  let kept = 0
  const draftable = items
    .filter((item) => item.status === ProposalItemStatus.Pending)
    .filter((item) => item.change.op === 'create_element' || item.change.op === 'create_relation')
    .map((item) => {
      const editable = editableFields(item.change) as DraftTextField[]
      const fields = editable.filter((field) => isUneditedText(item, field))
      kept += editable.length - fields.length
      return { item, fields }
    })
    .filter(({ fields }) => fields.length > 0)
    .sort((a, b) => a.item.position - b.item.position)
  return { draftable, kept }
}

/** What the model reads to draft the texts of `items`, from the proposal's map. */
export function draftSource(
  items: readonly ArchitectureProposalItem[],
  map: CodeMapValue,
  locale: ProposalDraftsSource['locale'],
): ProposalDraftsSource {
  const domains = map.nodes.filter(
    (node): node is Domain => node.kind === 'domain' && node.path !== undefined,
  )
  const domainByKey = new Map(domains.map((domain) => [domain.key, domain]))
  // The domain each pending creation is linked to by the same proposal.
  const linkedDomain = new Map<string, string>()
  for (const item of items) {
    if (item.status === ProposalItemStatus.Pending && item.change.op === 'link_code')
      linkedDomain.set(item.change.key, item.change.codeKeyPattern)
  }
  const described = new Map<string, DraftModule>()
  const moduleOf = (domain: Domain | undefined): string[] => {
    if (!domain) return []
    if (!described.has(domain.key)) described.set(domain.key, describeDomain(map, domain))
    return [domain.key]
  }
  const operations: DraftOperation[] = draftableItems(items).draftable.map(({ item, fields }) => {
    const change = item.change
    const named = new Set<string>()
    for (const evidence of change.evidence ?? []) {
      const byKey = evidence.codeKey ? domainByKey.get(evidence.codeKey) : undefined
      for (const key of moduleOf(byKey ?? domainHolding(domains, evidence.path))) named.add(key)
    }
    if (change.op === 'create_element') {
      const linked = linkedDomain.get(change.key)
      if (linked) for (const key of moduleOf(domainByKey.get(linked))) named.add(key)
      return {
        id: item.id,
        op: 'create_element',
        fields,
        key: change.key,
        kind: change.kind,
        ...(change.parentKey ? { parentKey: change.parentKey } : {}),
        label: change.label,
        modules: [...named].sort(),
      }
    }
    if (change.op !== 'create_relation') throw new Error('Not a draftable operation')
    return {
      id: item.id,
      op: 'create_relation',
      fields,
      fromKey: change.fromKey,
      toKey: change.toKey,
      relationLabel: change.label,
      modules: [...named].sort(),
    }
  })
  return {
    operations,
    modules: [...described.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
    locale,
  }
}
