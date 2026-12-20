import type { RequirementVerdictValue } from '@coreloom-uml/llm'
import type { RequirementVerdictOutput } from '#app/requirement-verdicts/validators/requirement-reviews-output'
import type {
  RequirementCategory,
  RequirementPriority,
} from '#app/requirements/constants/requirement'

/** One requirement with its latest stored verdict (null when none was made yet). */
export type RequirementStatusItemOutput = {
  id: number
  statement: string
  measure: string | null
  category: RequirementCategory
  priority: RequirementPriority
  verdict: RequirementVerdictOutput | null
}

/** How many requirements stand where. A dismissed verdict counts under its verdict too. */
export type RequirementStatusCountsOutput = {
  requirements: number
  verdicts: Record<RequirementVerdictValue, number>
  noVerdict: number
  stale: number
  dismissed: number
}

/** `GET /projects/:id/requirements/status` (and the MCP tool `list_requirement_status`). */
export type RequirementStatusOutput = {
  project: { id: number }
  requirements: RequirementStatusItemOutput[]
  counts: RequirementStatusCountsOutput
}

/** A node a requirement is linked to that lives under one of the paths asked. */
export type MatchedNodeOutput = {
  codeKey: string
  kind: string
  name: string
  path: string
}

/** The MCP tool `requirements_for_paths`. */
export type RequirementsForPathsOutput = {
  project: { id: number }
  /** The newest ready map the links were resolved against; null when no map was read (no link). */
  codeMapId: number | null
  requirements: (RequirementStatusItemOutput & { nodes: MatchedNodeOutput[] })[]
}
