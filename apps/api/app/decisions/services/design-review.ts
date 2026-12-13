import { hasUmlPart, type UmlSpec } from '@coreloom-uml/uml'
import { type DecisionPartRef, DecisionStatus } from '#app/decisions/constants/decision'
import Decision from '#app/decisions/models/decision'
import { reviewed } from '#app/decisions/services/agent-proposals'
import { withLinks } from '#app/decisions/services/decision-writes'
import {
  ModelFindingKind,
  modelSignalFindings,
} from '#app/decisions/services/model-signal-findings'
import Diagram from '#app/diagrams/models/diagram'
import { hydrateStoredViews } from '#app/model/services/linked-views'
import { RequirementPriority } from '#app/requirements/constants/requirement'
import Requirement from '#app/requirements/models/requirement'
import type User from '#app/users/models/user'

/** What the records of a project say against themselves, read without any model. */
export const DesignFindingKind = {
  /** A requirement that must hold, which no accepted decision serves. */
  UnservedRequirement: 'unserved_requirement',
  /** An accepted decision that names no view: nothing shows where it applies. */
  DecisionWithoutDiagram: 'decision_without_diagram',
  /** A superseded decision still named on views: they show a choice that no longer holds. */
  SupersededStillLinked: 'superseded_still_linked',
  /** A decision still standing names a part its view no longer has: renamed or removed since. */
  StalePart: 'stale_part',
  /** The architecture model's signals (`model-signal-findings.ts`). */
  ...ModelFindingKind,
} as const
export type DesignFindingKind = (typeof DesignFindingKind)[keyof typeof DesignFindingKind]

/** One finding: its kind and the requirement or decision it is about, with its text. */
export type DesignFinding = {
  kind: DesignFindingKind
  requirementId: number | null
  decisionId: number | null
  subject: string
  /** For a signal of the architecture model: the element it is about. */
  elementId?: number
  elementKey?: string
}

type ReviewedRequirement = { id: number; priority: RequirementPriority; statement: string }
type ReviewedDecision = {
  id: number
  title: string
  status: DecisionStatus
  requirementIds: number[]
  diagramIds: number[]
  parts?: readonly DecisionPartRef[]
}

/**
 * The findings of a project's records, requirements first: same input, same output. `views` are
 * the contents of the views decisions name parts of; a view without content has no part.
 */
export function reviewDesign(
  requirements: ReviewedRequirement[],
  decisions: ReviewedDecision[],
  views: ReadonlyMap<number, UmlSpec | null> = new Map(),
): DesignFinding[] {
  const accepted = decisions.filter((decision) => decision.status === DecisionStatus.Accepted)
  const served = new Set(accepted.flatMap((decision) => decision.requirementIds))
  const about = (kind: DesignFindingKind, { id, title }: ReviewedDecision): DesignFinding => ({
    kind,
    requirementId: null,
    decisionId: id,
    subject: title,
  })
  return [
    ...requirements
      .filter(({ id, priority }) => priority === RequirementPriority.Must && !served.has(id))
      .map(({ id, statement }) => ({
        kind: DesignFindingKind.UnservedRequirement,
        requirementId: id,
        decisionId: null,
        subject: statement,
      })),
    ...accepted
      .filter((decision) => decision.diagramIds.length === 0)
      .map((decision) => about(DesignFindingKind.DecisionWithoutDiagram, decision)),
    ...decisions
      .filter(({ status, diagramIds }) => status === DecisionStatus.Superseded && diagramIds.length)
      .map((decision) => about(DesignFindingKind.SupersededStillLinked, decision)),
    ...decisions
      .filter(({ status, parts = [] }) => {
        if (status === DecisionStatus.Superseded) return false
        return parts.some((part) => {
          const view = views.get(part.diagramId)
          return !view || !hasUmlPart(view, part)
        })
      })
      .map((decision) => about(DesignFindingKind.StalePart, decision)),
  ]
}

/**
 * The findings of the project with this id, from its stored requirements and decisions. `owner`,
 * the project's owner when the caller has it, saves reading it again to hydrate linked views.
 */
export async function projectDesignFindings(
  projectId: number,
  owner?: User,
): Promise<DesignFinding[]> {
  const [requirements, decisions] = await Promise.all([
    Requirement.query().where('projectId', projectId).orderBy('id', 'asc'),
    withLinks(reviewed(Decision.query().where('projectId', projectId))).orderBy('id', 'asc'),
  ])
  const viewIds = [...new Set(decisions.flatMap((d) => d.parts.map((part) => part.diagramId)))]
  const views = viewIds.length
    ? await Diagram.query().whereIn('id', viewIds).select('id', 'architectureId', 'content')
    : []
  const records = reviewDesign(
    requirements,
    decisions.map((decision) => ({
      id: decision.id,
      title: decision.title,
      status: decision.status,
      requirementIds: decision.requirements.map((requirement) => requirement.id),
      diagramIds: decision.diagrams.map((diagram) => diagram.id),
      parts: decision.parts,
    })),
    // Parts are named as the owner sees them: a linked view as the model names its elements.
    await hydrateStoredViews(views, owner),
  )
  return [...records, ...(await modelSignalFindings(projectId))]
}
