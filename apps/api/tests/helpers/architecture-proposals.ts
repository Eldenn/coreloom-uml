import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type { UmlSpec } from '@coreloom-uml/uml'
import type { TestContext } from '@japa/runner/core'
import ArchitectureProposal from '#app/architecture-proposals/models/architecture-proposal'
import ArchitectureProposalItem from '#app/architecture-proposals/models/architecture-proposal-item'
import {
  type CreateProposalResult,
  createProposal,
  type ProposalSource,
} from '#app/architecture-proposals/services/proposal-writes'
import { CodeMapStatus } from '#app/code-maps/constants/code-map'
import CodeMap from '#app/code-maps/models/code-map'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import type Project from '#app/projects/models/project'
import { addView, architecture, c4, ON, owner } from '#tests/helpers/model-views'

/*
 * Shared steps of the proposals specs (`tests/functional/architecture-proposals/`): an owner with
 * both flags, a linked architecture whose views drew the model, and proposals stored through
 * `createProposal`, the only creation path (the MCP tool of the next PR calls it the same way).
 */

type Client = TestContext['client']

export const AGENT: ProposalSource = { origin: 'agent', apiTokenId: null, agentLabel: 'Claude' }

/** The containers view: the API and Stripe, the API calling Stripe. */
export const CONTAINERS_VIEW = c4(
  [
    { id: 'api', label: 'API' },
    { id: 'stripe', kind: 'system', label: 'Stripe', external: true },
  ],
  [{ from: 'api', to: 'stripe', label: 'Calls' }],
)

/** The API's component view: the API drawn as a boundary, with its orders component. */
export const COMPONENTS_VIEW = {
  kind: 'c4',
  level: 'component',
  boundaries: [{ id: 'api', kind: 'container', label: 'API' }],
  elements: [{ id: 'orders', kind: 'component', label: 'Orders', boundary: 'api' }],
  relations: [],
} as unknown as UmlSpec

/**
 * An owner with `architecture-model` and `architecture-agents` on, a project, a linked
 * architecture of it with the containers view and the API's component view (which put `api`,
 * `stripe` and `orders` in the model, and `api → stripe "Calls"`).
 */
export async function proposalSetup(client: Client, email: string) {
  const context = await owner(client, email)
  await updateFlag(FeatureFlagKey.ArchitectureAgents, ON, context.user)
  const linked = await architecture(client, context.user, context.project.id)
  const containers = (await addView(client, context.user, linked.id, CONTAINERS_VIEW)).diagram
  const components = (await addView(client, context.user, linked.id, COMPONENTS_VIEW)).diagram
  return { ...context, architecture: linked, containers, components }
}

/** Stores a batch, failing the test when it is refused. */
export async function propose(
  project: Project,
  changes: unknown[],
  source: ProposalSource = AGENT,
  summary = 'Add the payments module',
) {
  const result = await createProposal(project, { summary, changes }, source)
  if (!result.ok) throw new Error(`Proposal refused: ${JSON.stringify(result)}`)
  return result
}

/** Stores a batch and answers what `createProposal` said, refused or not. */
export function tryPropose(
  project: Project,
  changes: unknown[],
  source: ProposalSource = AGENT,
): Promise<CreateProposalResult> {
  return createProposal(project, { summary: 'Proposal', changes }, source)
}

/** A code map row of the project (no file: the proposals never read it), as the drift's source. */
export async function codeSource(project: Project, branch = 'main'): Promise<ProposalSource> {
  const codeMap = await CodeMap.create({
    projectId: project.id,
    userId: project.userId,
    source: 'github',
    repositoryUrl: null,
    branch,
    commitSha: 'abc1234',
    extractor: 'graphify',
    extractorVersion: '0.9.108',
    status: CodeMapStatus.Ready,
    failureReason: null,
    nodeCount: 0,
    edgeCount: 0,
    storageKey: null,
  })
  // A commit id `proposal-source.ts` takes: 7 to 64 lowercase hexadecimal characters.
  return {
    origin: 'code',
    codeMapId: codeMap.id,
    baseCodeMapId: null,
    branch,
    repositoryUrl: null,
    commitSha: 'abc1234',
  }
}

/** The operations of a proposal, in the order sent. */
export const itemsOf = (proposal: Pick<ArchitectureProposal, 'id'>) =>
  ArchitectureProposalItem.query()
    .where('architectureProposalId', proposal.id)
    .orderBy('position', 'asc')

export const proposalRow = (id: number) => ArchitectureProposal.findOrFail(id)

/** The exit criterion's batch: the payments component, its call to Stripe, its box. */
export function paymentsBatch(componentViewId: number) {
  return [
    {
      op: 'create_element',
      key: 'payments',
      kind: 'component',
      parentKey: 'api',
      label: 'Payments',
      rationale: 'A payments module was added.',
      evidence: [{ path: 'apps/api/app/payments/payments-service.ts', line: 12 }],
    },
    { op: 'create_relation', fromKey: 'payments', toKey: 'stripe', label: 'Charges' },
    { op: 'add_to_view', viewId: componentViewId, key: 'payments' },
  ]
}
