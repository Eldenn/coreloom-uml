import type { ModelSignalCode } from '@coreloom-uml/uml'
import { type DesignFinding, projectDesignFindings } from '#app/decisions/services/design-review'
import { projectModelSignals, signalSubject } from '#app/model/services/model-signals'
import {
  type RequirementLinkFinding,
  requirementLinkFindings,
} from '#app/requirement-verdicts/services/requirement-link-findings'
import type User from '#app/users/models/user'

/*
 * The architecture model's signals as findings of the design review, after what the records say
 * against themselves (`projectReviewFindings`, answered by `GET /projects/:id/design-review` and
 * the assistant's `read_design_review`), with `architecture-model` on for the owner as well as
 * `design-records`. A finding of these kinds is about an element (`elementId`, `elementKey`),
 * never a requirement or a decision. Their kinds are their own (`ModelFindingKind`), combined
 * with `DesignFindingKind` only where the review is answered.
 */

/** The model's signals, one kind each: the codes of `MODEL_SIGNAL_CODES`. */
export const ModelFindingKind = {
  /** An element no view draws. */
  ElementInNoView: 'element_in_no_view',
  /** A container that does not say what it runs on. */
  ContainerWithoutTechnology: 'container_without_technology',
  /** A container that belongs to no system. */
  ContainerWithoutSystem: 'container_without_system',
  /** A component that belongs to no container. */
  ComponentWithoutContainer: 'component_without_container',
  /** A relation that does not say what it does. */
  RelationWithoutLabel: 'relation_without_label',
  /** A relation of the model no view draws. */
  RelationInNoView: 'relation_in_no_view',
  /** A deprecated element a current one still calls. */
  DeprecatedStillCalled: 'deprecated_still_called',
} as const satisfies Record<string, ModelSignalCode>
export type ModelFindingKind = (typeof ModelFindingKind)[keyof typeof ModelFindingKind]

/** Every signal code has its kind: a new code in `packages/uml` fails here until it is added. */
const everyCode: Record<ModelSignalCode, ModelFindingKind> = {
  element_in_no_view: ModelFindingKind.ElementInNoView,
  container_without_technology: ModelFindingKind.ContainerWithoutTechnology,
  container_without_system: ModelFindingKind.ContainerWithoutSystem,
  component_without_container: ModelFindingKind.ComponentWithoutContainer,
  relation_without_label: ModelFindingKind.RelationWithoutLabel,
  relation_in_no_view: ModelFindingKind.RelationInNoView,
  deprecated_still_called: ModelFindingKind.DeprecatedStillCalled,
}

/** A finding of the model: the element it is about, and what to show for it. */
export type ModelSignalFinding = {
  kind: ModelFindingKind
  requirementId: null
  decisionId: null
  /** The element's label, or the relation's line (`API → Database: Reads`), with labels. */
  subject: string
  /** The element it is about: the element, a relation's source, or the deprecated one. */
  elementId: number
  elementKey: string
  /**
   * The keys the signal names: the element's, or a relation's source then target. Only these tell
   * apart two relations of one source to targets that share a label.
   */
  keys: string[]
}

/** The model's signals of a project as findings; empty while `architecture-model` is off. */
export async function modelSignalFindings(projectId: number): Promise<ModelSignalFinding[]> {
  const { signals, elements } = await projectModelSignals(projectId)
  return signals.flatMap((signal) => {
    const element = elements.get(signal.keys[0] ?? '')
    if (!element) return []
    return [
      {
        kind: everyCode[signal.code],
        requirementId: null,
        decisionId: null,
        subject: signalSubject(signal, elements),
        elementId: element.id,
        elementKey: element.key,
        keys: [...signal.keys],
      },
    ]
  })
}

/** A finding the design review answers: one of the records, of the requirement links, or of the model. */
export type ReviewFinding = DesignFinding | RequirementLinkFinding | ModelSignalFinding

/**
 * The design review's findings of a project: its records' first, then its requirement links'
 * (`unlinked_requirement`, while `requirement-verdicts` is on for the owner), then its model's.
 */
export async function projectReviewFindings(
  projectId: number,
  owner?: User,
): Promise<ReviewFinding[]> {
  const [records, links, model] = await Promise.all([
    projectDesignFindings(projectId, owner),
    requirementLinkFindings(projectId, owner),
    modelSignalFindings(projectId),
  ])
  return [...records, ...links, ...model]
}
