import type {
  RequirementCategory,
  RequirementPriority,
} from '#app/requirements/constants/requirement'
import type { Paginated } from '#app/shared/pagination/paginate'

/** JSON shape of a requirement. */
export type RequirementOutput = {
  id: number
  projectId: number
  category: RequirementCategory
  priority: RequirementPriority
  statement: string
  measure: string | null
  createdAt: string
  updatedAt: string
}

/** Shape returned by `GET /projects/:id/requirements`. */
export type RequirementsListOutput = Paginated<RequirementOutput>

/** One requirement the model found in a document: not stored, the owner accepts or dismisses it. */
export type RequirementProposalOutput = {
  statement: string
  category: RequirementCategory
  priority: RequirementPriority
  measure: string | null
  /** The words of the document it comes from, found in the part sent. */
  passage: string
}

/** Shape returned by `POST /projects/:id/requirements/extractions`. */
export type RequirementExtractionOutput = {
  proposals: RequirementProposalOutput[]
  /** Proposals of the model left out: not quoted from the part, repeated, invalid, past the cap. */
  dropped: number
  /** Requirements the project can still take before its limit. */
  remaining: number
}
