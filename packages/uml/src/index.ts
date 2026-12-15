// Coreloom UML — the diagram model and its text formats, shared by the web app and the API.
// A diagram is stored as JSON (`UmlSpec`, checked by `validateDiagram`) and can be read from or
// written to Mermaid and PlantUML text. Plain functions with zod as the only dependency: nothing
// here renders or touches the DOM, so it runs the same in the browser and in Node.
import { parseUmlJson, parseUmlValue, toUmlJson, type UmlParseResult, type UmlSpec } from './uml.ts'
import { parseMermaid, toMermaid } from './uml-mermaid.ts'
import { isPlantUml, parsePlantUml, toPlantUml } from './uml-plantuml.ts'

/** The text formats a diagram is read from and written to. */
const DIAGRAM_TEXT_FORMATS = ['json', 'mermaid', 'plantuml'] as const

type DiagramTextFormat = (typeof DIAGRAM_TEXT_FORMATS)[number]

/** Reads a diagram from its text in the given format, with what couldn't be read as problems. */
function parseDiagramText(text: string, format: DiagramTextFormat): UmlParseResult {
  switch (format) {
    case 'json':
      return parseUmlJson(text)
    case 'mermaid':
      return parseMermaid(text)
    case 'plantuml':
      return parsePlantUml(text)
  }
}

/** Writes a diagram as text in the given format. */
function formatDiagramText(diagram: UmlSpec, format: DiagramTextFormat): string {
  switch (format) {
    case 'json':
      return toUmlJson(diagram)
    case 'mermaid':
      return toMermaid(diagram)
    case 'plantuml':
      return toPlantUml(diagram)
  }
}

/**
 * The format a text is written in, when it clearly says: `@startuml`, a JSON object, or a Mermaid
 * header. `null` when it doesn't.
 */
function detectDiagramTextFormat(text: string): DiagramTextFormat | null {
  if (isPlantUml(text)) return 'plantuml'
  if (/^\s*[{[]/.test(text)) return 'json'
  const first = text.trimStart().split(/\s/)[0] ?? ''
  return /^(classDiagram|sequenceDiagram|stateDiagram|erDiagram|flowchart|graph|C4\w+|---)/.test(
    first,
  )
    ? 'mermaid'
    : null
}

/**
 * Checks a value already out of JSON (a request body, a tool call) against the diagram schema:
 * the typed diagram when it matches, otherwise `diagram: null` and one problem per mismatch.
 */
function validateDiagram(value: unknown): UmlParseResult {
  return parseUmlValue(value)
}

export type {
  C4Boundary,
  C4Diagram,
  C4Element,
  C4ElementKind,
  C4Level,
  C4Relation,
  ClassDiagram,
  ClassMember,
  ClassRelation,
  ClassRelationKind,
  ClassVisibility,
  ErAttribute,
  ErCardinality,
  ErDiagram,
  ErEntity,
  ErKey,
  ErRelation,
  SequenceArrow,
  SequenceBlockKind,
  SequenceDiagram,
  SequenceParticipant,
  SequenceStep,
  StateDiagram,
  StateKind,
  StateTransition,
  UmlClass,
  UmlDiagramKind,
  UmlDirection,
  UmlLayout,
  UmlNote,
  UmlParseResult,
  UmlPoint,
  UmlProblem,
  UmlSpec,
  UmlState,
} from './uml.ts'
export { parseUmlJson, parseUmlValue, toUmlJson, umlElementIds } from './uml.ts'
export {
  type UmlChange,
  type UmlChangeKind,
  type UmlDeltaWords,
  umlDelta,
} from './uml-delta.ts'
export type {
  ActivityDiagram,
  ActivityFlow,
  ActivityNode,
  ActivityNodeKind,
  ComponentDiagram,
  ComponentElement,
  ComponentElementKind,
  ComponentRelation,
  ComponentRelationKind,
  DeploymentDiagram,
  DeploymentNode,
  DeploymentNodeKind,
  DeploymentRelation,
  DeploymentRelationKind,
  PackageDiagram,
  PackageElement,
  PackageElementKind,
  PackageRelation,
  PackageRelationKind,
  UseCaseDiagram,
  UseCaseElement,
  UseCaseElementKind,
  UseCaseRelation,
  UseCaseRelationKind,
} from './uml-elements.ts'
export { keepLayout, withoutLayout } from './uml-layout-merge.ts'
export { isMermaidSpec, type MermaidSpec, parseMermaid, toMermaid } from './uml-mermaid.ts'
export {
  type ArchitectureModel,
  architectureModelSchema,
  isModelKey,
  MODEL_ELEMENT_KIND_LIST,
  MODEL_ELEMENT_KINDS,
  MODEL_ELEMENT_SHAPES,
  MODEL_ELEMENT_STATUSES,
  MODEL_KEY_PATTERN,
  MODEL_LIMITS,
  MODEL_PROBLEM_CODES,
  MODEL_RELATION_INTERACTIONS,
  MODEL_RESERVED_KEYS,
  type ModelElement,
  type ModelElementKind,
  type ModelElementShape,
  type ModelElementStatus,
  type ModelKindRegistry,
  type ModelKindRule,
  type ModelLink,
  type ModelProblem,
  type ModelProblemCode,
  type ModelRelation,
  type ModelRelationInteraction,
  type ModelRelationRef,
  modelElementSchema,
  modelLinkSchema,
  modelRelationSchema,
} from './uml-model.ts'
export {
  type AdoptionArchitectureInput,
  type AdoptionCollision,
  type AdoptionDifference,
  type AdoptionDifferenceField,
  type AdoptionDifferenceValue,
  type AdoptionElement,
  type AdoptionInput,
  type AdoptionInvalidId,
  type AdoptionParticipant,
  type AdoptionPlan,
  type AdoptionRelation,
  type AdoptionVariant,
  type AdoptionViewInput,
  type AdoptionViewRef,
  adoptionPlan,
} from './uml-model-adoption.ts'
export {
  AGENT_MODEL_CHANGE_OPS,
  agentModelChangeSchema,
  applyChange,
  type ChangeFingerprintOptions,
  changeFingerprint,
  isNoOpChange,
  MODEL_CHANGE_CODE_MATCHES,
  MODEL_CHANGE_LIMITS,
  MODEL_CHANGE_OPS,
  MODEL_CHANGE_ORIGINS,
  MODEL_CHANGE_PROBLEM_CODES,
  MODEL_CHANGE_STATUSES,
  type ModelChange,
  type ModelChangeEvidence,
  type ModelChangeInput,
  type ModelChangeOf,
  type ModelChangeOp,
  type ModelChangeOrigin,
  type ModelChangeProblem,
  type ModelChangeProblemCode,
  type ModelChangeRuleCode,
  type ModelRelationChange,
  type ModelViewChange,
  modelChangeBatchSchema,
  modelChangeSchema,
} from './uml-model-change.ts'
export {
  type ChangeOrder,
  type ChangeSetCheck,
  type ChangeSetOptions,
  checkChangeSet,
  orderChanges,
} from './uml-model-change-check.ts'
export {
  checkProposal,
  type ModelChangeBatch,
  type ProposalCheck,
  type ProposalOptions,
} from './uml-model-change-proposal.ts'
export {
  SECRET_LIKE_PATTERNS,
  SECRET_SCAN_LENGTH,
  secretLikeInput,
  secretLikeProblem,
} from './uml-model-change-secrets.ts'
export {
  applyViewChange,
  MODEL_VIEW_FIT,
  type ModelViewFit,
  type ModelViewFitTable,
  viewChangeProblem,
} from './uml-model-change-views.ts'
export { checkModel } from './uml-model-check.ts'
export {
  MODEL_ELEMENT_ATTRIBUTES,
  type ModelDelta,
  type ModelDeltaOptions,
  type ModelElementAttribute,
  type ModelElementDelta,
  type ModelKeyRename,
  type ModelRenamedElement,
  modelDelta,
} from './uml-model-delta.ts'
export {
  extractFromView,
  type ModelElementChanges,
  type ModelExtraction,
  type ModelExtractionOptions,
  type ModelRelationChanges,
} from './uml-model-extract.ts'
export {
  type GeneratedViewOptions,
  generatedView,
  lowerLevelOf,
} from './uml-model-generated.ts'
export { type ImpliedRelation, impliedRelations } from './uml-model-implied.ts'
export { elementPartLabel, linkedElementNamed } from './uml-model-parts.ts'
export {
  drawsKey,
  type LinkedRelationRef,
  MODEL_REMOVE_ERROR_CODES,
  ModelRemoveError,
  type ModelRemoveErrorCode,
  relabelRelationInView,
  removeElementFromView,
  removeRelationFromView,
} from './uml-model-remove.ts'
export {
  MODEL_RENAME_ERROR_CODES,
  ModelRenameError,
  type ModelRenameErrorCode,
  renameKeyInView,
} from './uml-model-rename.ts'
export {
  MODEL_SIGNAL_CODES,
  type ModelAppearances,
  type ModelSignal,
  type ModelSignalCode,
  modelSignals,
  viewAppearances,
} from './uml-model-signals.ts'
export { hydrateView, linkedKeys } from './uml-model-views.ts'
export {
  hasUmlPart,
  UML_PART_ROLES,
  type UmlPart,
  type UmlPartRole,
  type UmlPartType,
  umlParts,
} from './uml-parts.ts'
export { isPlantUml, parsePlantUml, toPlantUml } from './uml-plantuml.ts'
export {
  stateToXState,
  XSTATE_PROBLEM_CODES,
  type XStateConfig,
  type XStateExport,
  type XStateNode,
  type XStateProblem,
  type XStateProblemCode,
  type XStateTransition,
  type XStateTransitions,
} from './uml-xstate.ts'
export {
  DIAGRAM_TEXT_FORMATS,
  type DiagramTextFormat,
  detectDiagramTextFormat,
  formatDiagramText,
  parseDiagramText,
  validateDiagram,
}
