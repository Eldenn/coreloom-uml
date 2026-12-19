// Query and mutation hooks for a project's architecture proposals (behind `architecture-agents`
// and `architecture-model`): the changes to its model that coding agents and the code maps
// propose, reviewed by the owner one operation at a time. And the pure functions the review reads
// them through: which operations an operation waits for, who sent a proposal, where an evidence
// opens on GitHub, what each operation changes, and why the API refused a gesture.
//
// Everything a source sent (a summary, a label, a rationale, an evidence path) is a stranger's
// text: it is handed to the components as plain strings, never as HTML or Markdown.
import {
  applyChange,
  type ArchitectureModel,
  MODEL_CHANGE_PROBLEM_CODES,
  MODEL_LIMITS,
  MODEL_PROBLEM_CODES,
  type ModelChange,
  type ModelChangeEvidence,
  type ModelChangeOp,
  type ModelElement as ModelElementSpec,
  type ModelProblemCode,
  type ModelRelation as ModelRelationSpec,
} from '@coreloom-uml/uml'
import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'

import type { ChangeEvidence, ChangeOperation } from '@/components/ui/change-proposal-card'
import type { FieldChange } from '@/components/ui/field-diff'
import { architectureKeys } from '@/lib/architectures'
import { client } from '@/lib/client'
import { invalidateGraphNodes } from '@/lib/code-graph'
import { useFeature } from '@/lib/feature-flags'
import { modelKeys } from '@/lib/model-keys'
import { projectKeys } from '@/lib/projects'
import { refusalDecides } from '@/lib/proposal-decisions'
import type { Messages } from '@/messages'

export type ProposalsPage = Awaited<ReturnType<typeof client.api.projects.proposals.index>>
export type Proposal = ProposalsPage['data'][number]
export type ProposalItem = Proposal['items'][number]
export type ProposalsCount = Awaited<ReturnType<typeof client.api.projects.proposals.count>>
type EditBody = Parameters<typeof client.api.proposalItems.update>[0]['body']

export const PROPOSAL_ORIGINS = ['agent', 'code'] as const
export type ProposalOrigin = (typeof PROPOSAL_ORIGINS)[number]
/** The statuses of a proposal that waits for nothing any more: the history. */
export const ENDED_PROPOSAL_STATUSES = ['settled', 'superseded'] as const
export type EndedProposalStatus = (typeof ENDED_PROPOSAL_STATUSES)[number]

/**
 * Proposals waiting, read in one page: at most ten from coding agents plus one per branch from the
 * code maps, well under the API's largest page.
 */
const PENDING_PER_PAGE = 100
/** Proposals per page of the history. */
export const HISTORY_PER_PAGE = 10

export const proposalKeys = {
  all: ['proposals'] as const,
  project: (projectId: number) => ['proposals', projectId] as const,
  pending: (projectId: number) => ['proposals', projectId, 'pending'] as const,
  history: (projectId: number, filters: HistoryFilters) =>
    ['proposals', projectId, 'history', filters] as const,
  count: (projectId: number) => ['proposals', projectId, 'count'] as const,
  detail: (projectId: number, id: number) => ['proposals', projectId, 'detail', id] as const,
}

/** How often the counter is read again while the review is shown (it moves without the owner). */
const COUNT_POLL_MS = 60_000

export interface HistoryFilters {
  status: EndedProposalStatus
  origin: ProposalOrigin | undefined
  page: number
}

/** Whether the review shows: both flags on (the API answers 404 otherwise). */
export function useProposalsShown(): boolean {
  const agents = useFeature('architecture-agents')
  const model = useFeature('architecture-model')
  return agents && model
}

/**
 * The proposals still waiting for the owner, newest first, each with its operations; `total`
 * says how many wait in all, more than `data` holds past one page.
 */
export function usePendingProposals(projectId: number, enabled: boolean) {
  return useQuery({
    queryKey: proposalKeys.pending(projectId),
    queryFn: async () => {
      const page = await client.api.projects.proposals.index({
        params: { id: projectId },
        query: { status: 'pending', perPage: PENDING_PER_PAGE },
      })
      return { data: page.data, total: page.meta.total }
    },
    enabled,
  })
}

/**
 * Proposals read one by one: those the owner decided an operation of during this visit, kept on
 * screen once they leave the pending list (a decision that ends a proposal must not take its card,
 * the focus and the announcement with it). Read again with every other proposal query.
 */
export function useProposalDetails(projectId: number, ids: readonly number[]) {
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: proposalKeys.detail(projectId, id),
      queryFn: async () => (await client.api.proposals.show({ params: { id } })).proposal,
    })),
  })
}

/** One page of the proposals that ended, newest first, filtered by status and origin. */
export function useProposalHistory(projectId: number, filters: HistoryFilters, enabled: boolean) {
  return useQuery({
    queryKey: proposalKeys.history(projectId, filters),
    queryFn: () =>
      client.api.projects.proposals.index({
        params: { id: projectId },
        query: {
          status: filters.status,
          page: filters.page,
          perPage: HISTORY_PER_PAGE,
          ...(filters.origin ? { origin: filters.origin } : {}),
        },
      }),
    placeholderData: keepPreviousData,
    enabled,
  })
}

/**
 * What waits for the owner. Read again every minute while shown; when it moved, the pending list
 * is read again too, so the header's count and the "To review" list agree.
 */
export function useProposalsCount(projectId: number, enabled: boolean) {
  const queryClient = useQueryClient()
  const queryKey = proposalKeys.count(projectId)
  return useQuery({
    queryKey,
    queryFn: async () => {
      const before = queryClient.getQueryData<ProposalsCount>(queryKey)
      const after = await client.api.projects.proposals.count({ params: { id: projectId } })
      if (before && before.operations !== after.operations)
        void queryClient.invalidateQueries({ queryKey: proposalKeys.pending(projectId) })
      return after
    },
    enabled,
    refetchInterval: enabled ? COUNT_POLL_MS : false,
  })
}

/**
 * After a gesture: the proposals and the counter always (a refused accept may have stored the
 * operation `stale` or `failed`); after an accept, the model, its sheets, the architectures (the
 * views a view operation or a removed relation rewrote) and the projects' counts too.
 */
function useRefresh(projectId: number, { model }: { model: boolean }) {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: proposalKeys.project(projectId) }),
      ...(model
        ? [
            queryClient.invalidateQueries({ queryKey: modelKeys.project(projectId) }),
            queryClient.invalidateQueries({ queryKey: architectureKeys.all }),
            queryClient.invalidateQueries({ queryKey: projectKeys.all }),
            // An accepted `link_code` links code: the opened nodes name the element (their badge).
            invalidateGraphNodes(queryClient),
          ]
        : []),
    ])
}

/** The pending list as `usePendingProposals` keeps it. */
export interface PendingRead {
  data: Proposal[]
  total: number
}

/**
 * The pending list with `proposal` as the API answered it after a decision, in place: it stays
 * listed (settled or not) until the list is read again, so the card the owner acted on never
 * shows the operation as it was before.
 */
export function withProposal(
  pending: PendingRead | undefined,
  proposal: Proposal,
): PendingRead | undefined {
  if (!pending) return pending
  return {
    ...pending,
    data: pending.data.map((listed) => (listed.id === proposal.id ? proposal : listed)),
  }
}

/** Whether the proposal, as read, shows every operation of `itemIds` decided. */
export function decisionShown(
  proposal: { items: readonly Pick<ItemRead, 'id' | 'status'>[] },
  itemIds: readonly number[],
): boolean {
  const ids = new Set(itemIds)
  return proposal.items.every((item) => !ids.has(item.id) || item.status !== 'pending')
}

/**
 * Whether a proposal on screen shows the refusal of `itemId` proposed again: the item no longer
 * keeps it out of new proposals, its status moved, or it is not shown any more. Until then the
 * card still holds a "Propose again" button that the next render would take away.
 */
export function resendShown(
  proposal: { items: readonly Pick<ItemRead, 'id' | 'status' | 'blocksResend'>[] },
  itemId: number,
): boolean {
  const item = proposal.items.find((candidate) => candidate.id === itemId)
  return item?.status !== 'rejected' || !item.blocksResend
}

/**
 * After a decision succeeded: the proposal the API answered (`{ proposal }` of accept, reject and
 * reject-rest) is written into what the cards read (the pending list and the proposal read one by
 * one) before the mutation resolves, so the card already holds the decision when it settles focus.
 * The reads under way are cancelled first, so an older answer cannot overwrite it; the background
 * refresh then reads everything again.
 */
function useAfterDecision(projectId: number, model: boolean) {
  const queryClient = useQueryClient()
  const refresh = useRefresh(projectId, { model })
  return {
    onSuccess: async ({ proposal }: { proposal: Proposal }) => {
      const detail = proposalKeys.detail(projectId, proposal.id)
      const pending = proposalKeys.pending(projectId)
      await Promise.all([
        queryClient.cancelQueries({ queryKey: detail }),
        queryClient.cancelQueries({ queryKey: pending }),
      ])
      queryClient.setQueryData(detail, proposal)
      queryClient.setQueryData<PendingRead>(pending, (read) => withProposal(read, proposal))
    },
    // A refusal that stored a status (stale, failed, decided elsewhere) is read before the card
    // settles; anything else (a success, a refusal that changed nothing) in the background, so
    // the card says it at once.
    onSettled: (_data: unknown, error: Error | null) =>
      refusalDecides(error) ? refresh() : void refresh(),
  }
}

/** Writes one operation into the model (and its view). */
export function useAcceptProposalItem(projectId: number) {
  const after = useAfterDecision(projectId, true)
  return useMutation({
    mutationFn: (itemId: number) => client.api.proposalItems.accept({ params: { id: itemId } }),
    ...after,
  })
}

/** Refuses one operation, and the pending operations that need it. */
export function useRejectProposalItem(projectId: number) {
  const after = useAfterDecision(projectId, false)
  return useMutation({
    mutationFn: (itemId: number) => client.api.proposalItems.reject({ params: { id: itemId } }),
    ...after,
  })
}

/** Changes the free texts of a pending operation, never what it does. */
export function useEditProposalItem(projectId: number) {
  const refresh = useRefresh(projectId, { model: false })
  return useMutation({
    mutationFn: ({ itemId, body }: { itemId: number; body: EditBody }) =>
      client.api.proposalItems.update({ params: { id: itemId }, body }),
    onSettled: refresh,
  })
}

/** Refuses every operation of a proposal still pending. */
export function useRejectRest(projectId: number) {
  const after = useAfterDecision(projectId, false)
  return useMutation({
    mutationFn: (proposalId: number) =>
      client.api.proposals.rejectRest({ params: { id: proposalId } }),
    ...after,
  })
}

/** Lifts the owner's refusal of an operation, so a source may send it again. */
export function useProposeAgain(projectId: number) {
  const refresh = useRefresh(projectId, { model: false })
  return useMutation({
    mutationFn: (itemId: number) =>
      client.api.proposalItems.proposeAgain({ params: { id: itemId } }),
    onSettled: refresh,
  })
}

// ── Pure functions ──────────────────────────────────────────────────────────────────────────────

type ProposalText = Messages['proposals']
type ModelText = Messages['model']

/** What the pure functions read of an operation. */
export type ItemRead = Pick<
  ProposalItem,
  | 'id'
  | 'position'
  | 'op'
  | 'change'
  | 'status'
  | 'failure'
  | 'problems'
  | 'dependsOn'
  | 'elementId'
  | 'before'
  | 'blocksResend'
>

/**
 * The operations of the same proposal this one needs accepted first and that still wait: they
 * block it until they are accepted. Empty once it is no longer pending. A dependency that ended
 * otherwise (stale, failed, refused) never will be accepted: see `deadDependencies`.
 */
export function blockingItems<T extends Pick<ItemRead, 'id' | 'status' | 'dependsOn'>>(
  item: T,
  items: readonly T[],
): T[] {
  if (item.status !== 'pending') return []
  const needed = new Set(item.dependsOn)
  return items.filter((other) => needed.has(other.id) && other.status === 'pending')
}

/**
 * The dependencies of a pending operation that ended without being accepted (stale, failed,
 * refused): it can no longer be accepted, only refused.
 */
export function deadDependencies<T extends Pick<ItemRead, 'id' | 'status' | 'dependsOn'>>(
  item: T,
  items: readonly T[],
): T[] {
  if (item.status !== 'pending') return []
  const needed = new Set(item.dependsOn)
  return items.filter(
    (other) => needed.has(other.id) && other.status !== 'pending' && other.status !== 'accepted',
  )
}

/** The first seven characters of a commit, as Git shows it short; null for one not a commit. */
export function shortSha(sha: string | null): string | null {
  return sha !== null && COMMIT.test(sha) ? sha.slice(0, 7) : null
}

const COMMIT = /^[0-9a-f]{7,64}$/

/**
 * Who sent a proposal, as one line: "<token name> via MCP" for a coding agent, "Code map · commit
 * <short sha> on <branch>" for the code maps (with what of the two it has).
 */
export function authorLine(
  proposal: Pick<Proposal, 'origin' | 'agentLabel' | 'commitSha' | 'branch'>,
  t: ProposalText,
): string {
  if (proposal.origin === 'agent') return t.viaMcp(proposal.agentLabel ?? t.unknownAgent)
  const sha = shortSha(proposal.commitSha)
  const branch = proposal.branch
  if (sha && branch) return t.fromCodeAt(sha, branch)
  if (sha) return t.fromCodeCommit(sha)
  if (branch) return t.fromCodeBranch(branch)
  return t.fromCode
}

/** What a link to GitHub reads of the repository the project follows. */
export interface FollowedRepository {
  repositoryUrl: string
}

/** `https://github.com/<owner>/<name>`, the shape the API stores a followed repository in. */
const GITHUB_REPOSITORY =
  /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/

/** What an evidence's link reads of its proposal: who sent it, its map's repository, its commit. */
export type EvidenceSource = Pick<Proposal, 'origin' | 'codeMapRepositoryUrl' | 'commitSha'>

/**
 * The repository an evidence of `source` lives in. A code map's proposal names its own map's
 * repository (`codeMapRepositoryUrl`, null once the map is gone or when it holds no GitHub
 * repository): its commit is that map's, which the followed repository may not hold (a map pushed
 * from another repository, a follow changed since). A coding agent's proposal keeps the repository
 * the project follows: an agent's token says nothing of the repository it works in.
 */
export function evidenceRepository(
  source: Pick<EvidenceSource, 'origin' | 'codeMapRepositoryUrl'>,
  follow: FollowedRepository | null | undefined,
): string | null {
  if (source.origin === 'code') return source.codeMapRepositoryUrl
  return follow?.repositoryUrl ?? null
}

/**
 * Where an evidence opens on GitHub: the file at the proposal's commit, in its repository
 * (`evidenceRepository`). Built only from that repository's address (never from a URL a source
 * sent), the commit when it is one, and the path encoded segment by segment; null without a GitHub
 * repository, without a commit, or for a path that is not a plain relative one.
 */
export function evidenceHref(
  evidence: Pick<ModelChangeEvidence, 'path' | 'line'>,
  source: EvidenceSource,
  follow: FollowedRepository | null | undefined,
): string | null {
  const repositoryUrl = evidenceRepository(source, follow)
  if (repositoryUrl === null || !GITHUB_REPOSITORY.test(repositoryUrl)) return null
  const { commitSha } = source
  if (commitSha === null || !COMMIT.test(commitSha)) return null
  const segments = evidence.path.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return null
  const path = segments.map(encodeURIComponent).join('/')
  const line = evidence.line === undefined ? '' : `#L${String(evidence.line)}`
  return `${repositoryUrl}/blob/${commitSha}/${path}${line}`
}

/** The evidence of an operation, as the card shows it: a place, and a link when there is one. */
export function evidenceOf(
  change: ModelChange,
  source: EvidenceSource,
  follow: FollowedRepository | null | undefined,
): ChangeEvidence[] {
  return (change.evidence ?? []).map((evidence) => {
    const href = evidenceHref(evidence, source, follow)
    return {
      path: evidence.path,
      ...(evidence.line === undefined ? {} : { line: evidence.line }),
      ...(href ? { href } : {}),
    }
  })
}

/** The keys of the model elements an operation names. */
export function changeKeys(change: ModelChange): string[] {
  switch (change.op) {
    case 'create_element':
    case 'update_element':
      return [change.key, ...(change.parentKey ? [change.parentKey] : [])]
    case 'create_relation':
    case 'update_relation':
    case 'remove_relation':
      return [change.fromKey, change.toKey]
    default:
      return [change.key]
  }
}

/** Whether an operation is about an element: it targets it, or names it by its key. */
export function concernsElement(
  item: Pick<ItemRead, 'elementId' | 'change'>,
  element: { id: number; key: string },
): boolean {
  return item.elementId === element.id || changeKeys(item.change).includes(element.key)
}

/** The free texts of an operation the owner may edit (the API's own list, `editableFields`). */
export type EditableText = 'label' | 'description' | 'technology'

export function editableTexts(change: ModelChange): EditableText[] {
  switch (change.op) {
    case 'create_element':
      return ['label', 'description', 'technology']
    case 'update_element':
      return (['label', 'description', 'technology'] as const).filter(
        (field) => change[field] !== undefined,
      )
    case 'create_relation':
      return ['technology']
    case 'update_relation':
      return change.technology === undefined ? [] : ['technology']
    default:
      return []
  }
}

/** The texts the edit form starts from: what the operation sends now, empty when nothing. */
export function editValues(change: ModelChange): Record<EditableText, string> {
  const sent = change as Partial<Record<EditableText, string | null>>
  return {
    label: sent.label ?? '',
    description: sent.description ?? '',
    technology: sent.technology ?? '',
  }
}

/** The body of `PATCH /proposal-items/:id`: the editable texts only, an empty one cleared. */
export function editBody(
  change: ModelChange,
  values: Record<EditableText, string>,
): Partial<Record<EditableText, string | null>> {
  const body: Partial<Record<EditableText, string | null>> = {}
  for (const field of editableTexts(change)) {
    const value = values[field].trim()
    // A label is never cleared (the form asks for one); an empty text clears the others.
    body[field] = field !== 'label' && value === '' ? null : value
  }
  return body
}

/** The bounds of the editable texts, from the model's. */
export const EDIT_LIMITS: Record<EditableText, number> = {
  label: MODEL_LIMITS.labelLength,
  description: MODEL_LIMITS.descriptionLength,
  technology: MODEL_LIMITS.technologyLength,
}

/** Names an element by its key: its label in the model, else in the proposal, else the key. */
export type ElementName = (key: string) => string

/** An element's name for a reader: its label in `model`, else its key. */
export function elementNamer(model: ArchitectureModel): ElementName {
  const labels = new Map(model.elements.map((element) => [element.key, element.label]))
  return (key) => labels.get(key) ?? key
}

/** What an operation changes, named for a reader: an element, a relation, an element in a view. */
export function operationTarget(
  change: ModelChange,
  name: ElementName,
  viewTitle: (viewId: number) => string,
  t: ProposalText,
): string {
  switch (change.op) {
    case 'create_element':
      return change.label
    case 'create_relation':
    case 'update_relation':
    case 'remove_relation':
      return t.relationTarget(name(change.fromKey), name(change.toKey), change.label)
    case 'add_to_view':
    case 'remove_from_view':
      return t.viewTarget(name(change.key), viewTitle(change.viewId))
    default:
      return name(change.key)
  }
}

type Fields = Record<string, string | null>

/** An element's fields as the diff shows them, each in words. */
function elementFields(
  element: ModelElementSpec | undefined,
  name: ElementName,
  tm: ModelText,
  t: ProposalText,
): Fields {
  if (!element) return {}
  return {
    kind: tm.kinds[element.kind],
    // Named like every other element of the card: its label, not its key.
    parent: element.parentKey === undefined ? null : name(element.parentKey),
    label: element.label,
    description: element.description ?? null,
    technology: element.technology ?? null,
    external: element.external ? t.yes : t.no,
    shape: tm.shapes[element.shape ?? 'box'],
    status: tm.statuses[element.status],
  } satisfies Fields
}

function relationFields(relation: ModelRelationSpec | undefined, tm: ModelText): Fields {
  if (!relation) return {}
  return {
    label: relation.label,
    technology: relation.technology ?? null,
    interaction: relation.interaction ? tm.interactions[relation.interaction] : null,
  } satisfies Fields
}

const isRelation = (
  value: ModelElementSpec | ModelRelationSpec | null,
): value is ModelRelationSpec => value !== null && 'fromKey' in value

/**
 * The fields an operation changes, before → after: `before` as the API stored it at the sending
 * (nothing for a creation) and `after` the same row once the operation applies
 * (`applyChange` of `@coreloom-uml/uml`). View operations change no field (their preview shows
 * them); a code link says what it links.
 */
export function itemFields(
  item: Pick<ItemRead, 'change' | 'before'>,
  name: ElementName,
  tm: ModelText,
  t: ProposalText,
): FieldChange[] {
  const { change, before } = item
  const labels = {
    kind: tm.kind,
    parent: tm.parent,
    label: tm.label,
    description: tm.description,
    technology: tm.technology,
    external: tm.externalField,
    shape: tm.shape,
    status: tm.status,
    interaction: tm.interaction,
    codeKeyPattern: t.codeKeyPattern,
    match: t.match,
  }
  const diff = (from: Fields, to: Fields): FieldChange[] => {
    const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])]
    return keys
      .map((key) => ({
        name: labels[key as keyof typeof labels],
        before: from[key] ?? null,
        after: to[key] ?? null,
      }))
      .filter((field) => (field.before ?? '') !== (field.after ?? ''))
  }
  switch (change.op) {
    case 'create_element':
    case 'update_element':
    case 'deprecate_element': {
      const element = before !== null && !isRelation(before) ? before : undefined
      const model: ArchitectureModel = { elements: element ? [element] : [], relations: [] }
      const after = applyChange(model, change).elements.find((e) => e.key === change.key)
      return diff(elementFields(element, name, tm, t), elementFields(after, name, tm, t))
    }
    case 'create_relation':
    case 'update_relation':
    case 'remove_relation': {
      const relation = isRelation(before) ? before : undefined
      const model: ArchitectureModel = { elements: [], relations: relation ? [relation] : [] }
      const after = applyChange(model, change).relations.find(
        (r) => r.fromKey === change.fromKey && r.toKey === change.toKey && r.label === change.label,
      )
      return diff(relationFields(relation, tm), relationFields(after, tm))
    }
    case 'link_code':
      return diff({}, { codeKeyPattern: change.codeKeyPattern, match: t.matches[change.match] })
    default:
      return []
  }
}

/**
 * The model as the proposal would leave it before `item`: the model now, with the pending model
 * operations sent before it applied (an element a view operation adds may be created by the same
 * proposal). Accepted ones are already in the model.
 */
export function modelBefore(
  model: ArchitectureModel,
  item: Pick<ItemRead, 'position'>,
  items: readonly Pick<ItemRead, 'position' | 'status' | 'change'>[],
): ArchitectureModel {
  return items
    .filter((other) => other.position < item.position && other.status === 'pending')
    .reduce((next, other) => applyChange(next, other.change), model)
}

const CARD_STATUS = {
  pending: 'pending',
  accepted: 'accepted',
  rejected: 'refused',
  stale: 'stale',
  failed: 'failed',
} as const satisfies Record<ProposalItem['status'], string>

const isModelProblem = (code: unknown): code is ModelProblemCode =>
  typeof code === 'string' && (MODEL_PROBLEM_CODES as readonly string[]).includes(code)

/**
 * The codes of the problems the proposals' routes attach to an operation besides the model's
 * (`MODEL_PROBLEM_CODES`): the change set's rules (`checkChangeSet`, a secret-like value) and the
 * review's own (`proposal-reviews.ts`). Each has a sentence in `messages.proposals.problems`.
 */
export const PROPOSAL_PROBLEM_CODES = [
  ...MODEL_CHANGE_PROBLEM_CODES,
  'target_missing',
  'model_full',
  'view_not_linked',
  'view_unreadable',
  'code_pattern_held',
  'code_links_full',
  'code_pattern_invalid',
  'code_match_unsupported',
  'invalid_input',
] as const
export type ProposalProblemCode = (typeof PROPOSAL_PROBLEM_CODES)[number]

const isProposalProblem = (code: unknown): code is ProposalProblemCode =>
  typeof code === 'string' && (PROPOSAL_PROBLEM_CODES as readonly string[]).includes(code)

/**
 * A problem the API attached, in the owner's language: the model's or the review's sentence for a
 * known code; the API's own message only for a code this screen does not know.
 */
export function problemText(
  problem: { code?: unknown; message?: unknown },
  t: ProposalText,
  tm: ModelText,
): string | null {
  if (isModelProblem(problem.code)) return tm.problems[problem.code]
  if (isProposalProblem(problem.code)) return t.problems[problem.code]
  return typeof problem.message === 'string' ? problem.message : null
}

/** The problems' sentences, each once. */
export function problemTexts(
  problems: readonly { code?: unknown; message?: unknown }[],
  t: ProposalText,
  tm: ModelText,
): string[] {
  const said = problems.map((problem) => problemText(problem, t, tm))
  return [...new Set(said.filter((text): text is string => text !== null))]
}

/** Why an operation failed, in the owner's language. */
function failureReason(
  item: Pick<ItemRead, 'failure' | 'problems'>,
  t: ProposalText,
  tm: ModelText,
) {
  const said = problemTexts(item.problems ?? [], t, tm)
  if (said.length > 0) return said.join(' ')
  return item.failure ? t.failures[item.failure] : undefined
}

/** The sentence under an operation's status, when there is one to say. */
function operationReason(item: ItemRead, context: OperationContext): string | undefined {
  const { t, tm } = context
  if (item.status === 'failed') return failureReason(item, t, tm)
  if (item.status === 'stale' && context.proposalStatus === 'superseded') return t.superseded
  if (item.status === 'pending') {
    const dead = deadDependencies(item, context.items)
    if (dead.length > 0)
      return t.cannotAccept(
        dead
          .map((other) =>
            t.deadDependency(t.position(other.position + 1), t.itemStatuses[other.status]),
          )
          .join(', '),
      )
  }
  if (item.status === 'rejected' && !item.blocksResend) return t.notBlocking
  return undefined
}

export interface OperationContext {
  items: readonly ItemRead[]
  proposalStatus: Proposal['status']
  name: ElementName
  viewTitle: (viewId: number) => string
  /** The repository the project follows: where a coding agent's evidence opens. */
  follow: FollowedRepository | null | undefined
  source: EvidenceSource
  t: ProposalText
  tm: ModelText
}

/** An operation named for a reader: its kind and what it changes ("Create element Payments"). */
export function operationName(item: Pick<ItemRead, 'op' | 'change'>, context: OperationContext) {
  const { name, viewTitle, t } = context
  return `${t.ops[item.op]} ${operationTarget(item.change, name, viewTitle, t)}`
}

/**
 * An operation as `ChangeProposalCard` shows it, every text a plain string handed over as sent:
 * its kind and target, its status, why it waits or failed, the source's rationale and evidence,
 * and whether its texts can be edited. The diff and the preview are the screen's.
 */
export function cardOperation(item: ItemRead, context: OperationContext): ChangeOperation {
  const { t } = context
  const blockedBy = blockingItems(item, context.items).map((other) =>
    t.operationRef(t.position(other.position + 1), operationName(other, context)),
  )
  const reason = operationReason(item, context)
  const evidence = evidenceOf(item.change, context.source, context.follow)
  return {
    id: String(item.id),
    type: t.ops[item.op],
    target: operationTarget(item.change, context.name, context.viewTitle, t),
    status: CARD_STATUS[item.status],
    ...(blockedBy.length > 0 ? { blockedBy } : {}),
    ...(reason ? { reason } : {}),
    ...(item.change.rationale ? { rationale: item.change.rationale } : {}),
    ...(evidence.length > 0 ? { evidence } : {}),
    editable: item.status === 'pending' && editableTexts(item.change).length > 0,
    resendable: item.blocksResend,
  }
}

/** The ops whose card shows a view, small, with the element marked. */
export const VIEW_OPS: ReadonlySet<ModelChangeOp> = new Set(['add_to_view', 'remove_from_view'])
