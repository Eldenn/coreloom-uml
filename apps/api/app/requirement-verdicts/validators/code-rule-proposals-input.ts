import vine from '@vinejs/vine'
import { CODE_RULE_PROPOSAL_LIMITS } from '#app/requirement-verdicts/constants/requirement-reviews'

/** The largest id of a Postgres integer column: past it, the query would fail. */
const ID_MAX = 2_147_483_647

/**
 * `POST /projects/:id/code-rule-proposals/accept` and `/delete`: the rules to handle, by id. The
 * ids that name no waiting rule of the project are not an error: the answer counts them.
 */
export const ruleProposalBatchInput = vine.create(
  vine.object({
    ids: vine
      .array(vine.number({ strict: true }).withoutDecimals().min(1).max(ID_MAX))
      .minLength(1)
      .maxLength(CODE_RULE_PROPOSAL_LIMITS.perProject)
      .distinct(),
  }),
)
