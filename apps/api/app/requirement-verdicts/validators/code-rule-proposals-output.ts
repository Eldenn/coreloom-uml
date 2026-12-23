import type {
  RequirementCategory,
  RequirementPriority,
} from '#app/requirements/constants/requirement'

export type CodeRuleProposalOutput = {
  id: number
  aiRunId: number | null
  moduleKey: string
  statement: string
  category: RequirementCategory
  priority: RequirementPriority
  /** Lines at `commit`, each with its GitHub link (null for a repository not on github.com). */
  evidence: { path: string; fromLine: number; toLine: number; url: string | null }[]
  codeKeys: string[]
  commit: string
  createdAt: string
}

/** `GET /projects/:id/code-rule-proposals`: every waiting proposal, by module then id. */
export type CodeRuleProposalsOutput = { data: CodeRuleProposalOutput[] }

/** `POST /code-rule-proposals/:id/accept`: the requirement made, and the code keys linked. */
export type AcceptedCodeRuleOutput = { requirementId: number; linked: number; leftOut: number }
