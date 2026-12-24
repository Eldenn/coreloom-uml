# Design tab redesign — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: approved by the owner on 2026-12-23.

**Goal:** Sort hundreds of rules by batch in a Design tab split into four views, in a project that
holds up to 500 requirements.

**Architecture:** The API gains two batch routes over `code_rule_proposals`, all or nothing under
the project's row lock. The web keeps the view, the filters and the open item in the URL, filters in
the browser with pure functions, and draws lists virtualised on the window's scroll. Existing cards'
content moves into side sheets, run settings into dialogs.

**Tech Stack:** AdonisJS, Lucid 22.4.2, VineJS, Japa; React 19, TanStack Router/Query/Virtual
3.14.20, Coreloom UI, Vitest, Playwright + axe. No new dependency.

**Spec:** `docs/specs/2026-12-23-design-tab-redesign-design.md`

## Global Constraints

- Worktree `.claude/worktrees/design-tab-redesign`, branch `feat/design-tab-redesign`; one pull
  request; one commit per task at least, Conventional Commits, no credit to a coding assistant.
- A project holds at most **500** requirements, **500** waiting rules, **100** decisions. No migration.
- `apps/api/.adonisjs/client/registry/` is regenerated and committed after a route change.
- Every string of the interface is in `apps/web/src/messages.ts`, `en` and `fr`.
- The page is the only thing that scrolls. Tokens only, light and dark, 390 and 1280 px.
- Logs hold ids and counts: never a statement, a path or a code key.
- Never read or copy a `.env` file. If the API tests cannot run in the worktree without one, stop
  and ask the owner.
- Lucid's `createMany` sends one INSERT per row (checked in 22.4.2): a batch uses
  `trx.insertQuery().table(...).multiInsert(...)`, and sets `created_at` / `updated_at` itself.
- PostgreSQL takes at most 65,535 parameters in a statement: links are inserted 1,000 at a time.
- Prompt instructions do not change. The only new words a model reads are `(N more not sent)`,
  already used by the assistant's block, and the field `requirementsLeftOut` of a tool.

## Review Focus

1. A batch where some rules were handled in another window: the rest is accepted, the owner is told
   how many were missing, and the selection is emptied (Tasks 2 and 7).
2. 500 rules of 20 code keys each: 10,000 links in one transaction, past the parameter limit if sent
   at once (Task 2).
3. An address naming an item, a module or a view that no longer exists: the list shows, no sheet, no
   error (Tasks 4 and 6).
4. A search typed without accents or capitals, "propriete" for "Propriété" (Task 4).
5. Tab and Shift + Tab, then a batch, in a virtualised list: focus never falls on the page's body
   (Tasks 5 and 7).

---

### Task 1: 500 requirements, created under the project's lock

**Files:**
- Modify: `apps/api/app/requirements/constants/requirement.ts`, `apps/api/app/requirements/services/requirement-writes.ts`, `apps/api/app/transfers/services/import-bundle.ts:267`, `apps/api/app/requirement-verdicts/services/code-rule-proposals.ts` (`acceptRuleProposal`)
- Test: `apps/api/tests/functional/requirements/requirements.spec.ts`, `apps/api/tests/functional/requirement-verdicts/code-rule-proposals.spec.ts`, the import's existing spec

**Interfaces — produces:**
- `REQUIREMENT_LIMITS.perProject = 500`
- `createRequirements(project: Project, fields: readonly RequirementFields[], trx: TransactionClientContract): Promise<Requirement[] | 'full'>`: locks the project's row, counts, inserts in one statement, answers the rows in the order of `fields`; `full` writes nothing
- `createRequirement(project, fields, client?)`: same signature; opens a transaction when given none and calls `createRequirements`

- [ ] **Step 1: Failing tests**
  - `two requirements created at once at 499 make one`: 499 rows, two `POST` in `Promise.all`; statuses are `[201, 409]` in any order, 500 rows held.
  - `an import of 500 requirements is taken, 501 refused`: decisions still name the right requirement (first and last `ref` checked).
  - `an accept and a creation at once at 499 make one requirement`.
- [ ] **Step 2: Run, see them fail** — `cd apps/api && node ace test functional --files="requirements.spec.ts" --files="code-rule-proposals.spec.ts"`
- [ ] **Step 3: Implement.** `acceptRuleProposal` locks the project's row before the proposal's. The import calls `createRequirements` once, not in its loop.
- [ ] **Step 4: Run, see them pass**, with the import's spec.
- [ ] **Step 5: Commit** — `feat(api): hold up to 500 requirements in a project`

### Task 2: Accept and delete rules by batch

**Files:**
- Create: `apps/api/app/requirement-verdicts/validators/code-rule-proposals-input.ts`
- Modify: `services/code-rule-proposals.ts`, `services/requirement-code-links.ts`, `controllers/code-rule-proposals-controller.ts`, `validators/code-rule-proposals-output.ts` (all under `app/requirement-verdicts/`), `apps/api/start/routes.ts:515`, `apps/api/.adonisjs/client/registry/`
- Test: `apps/api/tests/functional/requirement-verdicts/code-rule-proposals.spec.ts`

**Interfaces**
- Consumes: `createRequirements` (Task 1)
- Produces:
  - `ruleProposalBatchInput`: `{ ids }`, integers from 1, 1 to `CODE_RULE_PROPOSAL_LIMITS.perProject`, distinct
  - `POST /projects/:id/code-rule-proposals/accept` as `projects.code_rule_proposals.accept_many` → 200 `AcceptedCodeRulesOutput = { accepted: number; missing: number; linked: number; leftOut: number }`, or 409 `REQUIREMENTS_FULL`
  - `POST /projects/:id/code-rule-proposals/delete` as `projects.code_rule_proposals.destroy_many` → 200 `{ deleted: number }`
  - `acceptRuleProposals(project: Project, ids: readonly number[]): Promise<AcceptedCodeRulesOutput | 'full'>`
  - `deleteRuleProposals(projectId: number, ids: readonly number[]): Promise<number>`
  - `linkNewRequirements(links: readonly { requirement: Requirement; codeKeys: readonly string[] }[], trx): Promise<number>`: confirmed links of origin `owner` for requirements made in `trx`, at most `REQUIREMENT_LINK_LIMITS.perRequirement` each; answers how many were stored

- [ ] **Step 1: Failing tests**, for both routes where it applies:
  - success: 3 rules, one with a key absent from the map → `{ accepted: 3, missing: 0, linked: 2, leftOut: 1 }`, no proposal left, requirements in the order of the proposals' ids
  - 422 for `[]`, 501 ids, a repeated id, a string; 401 without a session; 404 for another account's project and with each flag off
  - ids of another project of the same account count as `missing` and stay
  - 499 held and 2 rules → 409, 499 requirements and 2 rules left, no link
  - two batches at once over the same ids: `accepted` adds up to the number of rules, `missing` too
  - a batch and a single accept of one of its rules at once: one requirement, no deadlock
  - 500 rules of 20 keys each in the map: 500 requirements, 10,000 links; duration printed with `console.info` as the existing perf tests do
- [ ] **Step 2: Run, see them fail** (404 on the routes)
- [ ] **Step 3: Implement.** Read the newest map before the transaction: it may come from storage. In the transaction: project's row, then proposals `whereIn` ordered by id `forUpdate`, `createRequirements`, `linkNewRequirements`, delete. A failed link fails the batch.
- [ ] **Step 4: Regenerate the client registry, run, see them pass**, and `pnpm --filter @coreloom-uml/api check-types`
- [ ] **Step 5: Commit** — `feat(api): accept or delete rules found in the code by batch`

### Task 3: What a model reads and judges with 500 requirements

**Files:**
- Create: `packages/llm/src/fitting.ts`
- Modify: `packages/llm/src/{assistant,requirement-extraction,design-review,index}.ts`; in `apps/api/app/`: `requirements/controllers/requirement-extractions-controller.ts`, `assistant/actions/design-actions.ts`, `mcp/services/mcp-server.ts` (comment only), `requirement-verdicts/controllers/requirement-reviews-controller.ts`, `requirement-verdicts/validators/requirement-reviews-{input,output}.ts`
- Test: `packages/llm/src/{assistant,requirement-extraction,design-review}.test.ts`, `requirement-verdicts.spec.ts`, the assistant's spec that covers `read_project_design`

**Interfaces — produces:**
- `fittingItems<T>(items: readonly T[], room: number, lengthOf: (item: T) => number): T[]` and `fitting(lines, room): string` (moved from `assistant.ts`)
- `REQUIREMENTS_PROMPT_MAX_LENGTH = 12_000`, `DESIGN_REQUIREMENTS_MAX_LENGTH = 8_000`
- `read_project_design` answers `requirementsLeftOut: number` beside its lists
- `RequirementReviewEstimateOutput.upToDate: number`: judgeable requirements left out because their verdict is current
- `scope?: 'pending' | 'all'` on the estimate's query and the run's body, `pending` when absent, ignored when `requirementIds` is given

- [ ] **Step 1: Failing tests**
  - `designBlock` with 500 requirements of 200 characters and 5 decisions holds all 5 decisions; its requirements part is at most 8,000 characters plus the note. With no decision, requirements take up to 12,000.
  - The extraction and design review prompts with 500 requirements hold at most 12,000 characters of them and `(N more not sent)`; a proposal repeating an unsent requirement is still dropped as `duplicate`.
  - Extraction receives `must` statements first.
  - `read_project_design` with 500: `requirements.length + requirementsLeftOut === 500`, `must` first.
  - Verdict run without ids: one requirement judged and current, one stale, one never judged → the run takes the last two, the estimate says `upToDate: 1`; `scope: 'all'` takes three; all current → 409 `nothing_to_judge`.
  - The existing test `without ids a run judges the requirements the estimate counts` still passes.
- [ ] **Step 2: Run, see them fail** — `pnpm --filter @coreloom-uml/llm test` and the API specs
- [ ] **Step 3: Implement.** Current means a row in `requirement_verdicts` with `staleAt` null; filter before the slice to `requirementsPerReview`. `designReviewSource` already orders `must` first.
- [ ] **Step 4: Run, see them pass**
- [ ] **Step 5: Commit** — `feat(api): bound what a model reads and judges of 500 requirements`

### Task 4: The web's data and the pure functions of the views

**Files:**
- Create: `apps/web/src/lib/design-views.ts`, `apps/web/src/lib/design-views.test.ts`
- Modify: `apps/web/src/lib/{design-records,code-rule-passes,requirement-verdicts,verdict-runs}.ts`, `apps/web/src/lib/spec-layer.perf.test.ts`, `apps/web/src/routes/_authed.projects.$projectId.tsx:52`
- Test: `design-views.test.ts`

**Interfaces — produces:**
- `DESIGN_VIEWS = ['requirements', 'decisions', 'rules', 'review'] as const`, `DesignView`
- URL parameters, each `.optional().catch(undefined)`: `list: DesignView`, `q: string`, `category`, `priority`, `status` (decision), `verdict` (`met|partial|not_met|undecidable|stale|unjudged`), `module: string`, `item: number`, `handled: boolean`. `DesignSearch` is their type.
- `visibleDesignView(asked: DesignView | undefined, flags: { rules: boolean }): DesignView`
- `matchesText(query: string, ...texts: string[]): boolean`: every word, without case or accents
- `filterRequirements`, `filterDecisions`, `filterRules(items, search: DesignSearch, …)`, each pure, order kept
- `keepVisible(selected: ReadonlySet<number>, visible: readonly number[]): ReadonlySet<number>`
- `toggleRange(selected, visible: readonly number[], from: number | null, to: number, on: boolean): ReadonlySet<number>`
- `roomLeft(held: number, limit: number): number`, `overRoom(selected: number, room: number): number` (how many to deselect, 0 when it fits)
- `reviewCount(verdicts, findings): number`: open verdicts that are not `met` or are stale, plus open model findings
- `useAcceptRuleProposals(projectId)`, `useDeleteRuleProposals(projectId)`: mutations over `readonly number[]`, invalidating what the single ones do
- `useRequirements` answers the whole list: page 1, then the others in `Promise.all`; `DESIGN_LIMITS.requirementsPerProject = 500`
- `useReviewEstimate(projectId, provider, capUsd, scope)` and `scope` in `useStartVerdictRun`, `scope` part of the query key

- [ ] **Step 1: Failing tests**: each pure function; among them `matchesText('propriete', 'Propriété du projet') === true`, an unknown `module` giving an empty list and no throw, `keepVisible` dropping hidden ids, `toggleRange` across a filtered list and with `from` hidden (then only `to`), `overRoom(20, 15) === 5`, `reviewCount` counting a stale `met` and not a dismissed one.
- [ ] **Step 2: Run, see them fail** — `pnpm --filter @coreloom-uml/web exec vitest run src/lib/design-views.test.ts`
- [ ] **Step 3: Implement.** The page's own `navigate({ search: { tab: next } })` already clears the filters on a change of tab.
- [ ] **Step 4: Set the perf test to 500 requirements**, run it, write the new measures in its header. If a budget is passed, optimise `spec-layer.ts`; do not raise the budget.
- [ ] **Step 5: Run the web's unit tests and types. Commit** — `feat(web): read, filter and select the design records of a large project`

### Task 5: The tab's frame, Requirements and Decisions

**Files:**
- Create in `apps/web/src/design/`: `design-nav.tsx`, `design-filters.tsx`, `window-list.tsx`, `requirements-view.tsx`, `requirement-sheet.tsx`, `decisions-view.tsx`, `decision-sheet.tsx`
- Modify: `design-tab.tsx` (frame, shared queries, form dialogs), `design-forms.tsx` only if the picker below fails its test, `messages.ts`
- Delete: `agent-proposals.tsx` once its content is in `decisions-view.tsx`
- Test: create `apps/web/e2e/design-tab.spec.ts`; follow the new screen in `e2e/{requirement-verdicts,spec-layer}.spec.ts`

**Interfaces — produces:**
- `<DesignTab projectId search onSearch />`, `onSearch(change: Partial<DesignSearch>): void` (replaces the history entry for `q` and filters, pushes for `list` and `item`)
- `<DesignNav view counts flags />`: a `nav` of `Link`s with `aria-current`, counts formatted for the locale
- `<DesignFilters search onSearch fields trailing? />`, sticky under the header (`top-14`)
- `<WindowList items getKey renderItem estimateSize aria-label ref />`: `useWindowVirtualizer` with `scrollMargin`; rows carry `aria-setsize` and `aria-posinset`; the focused row stays mounted; its ref has `focusRow(index: number): void`

- [ ] **Step 1: Failing browser tests** (mocked API, as the existing specs)
  - `?tab=design` opens Requirements; the four links change the address; Back returns; a reload keeps view, filter and open item.
  - 500 requirements: fewer than 80 rows in the DOM, the last one reached with End, and no scrolling element inside the page.
  - Search and each filter; "no result" with a button that clears; loading, error and retry.
  - A row opens its sheet with measure, links, verdict, Edit, Delete; Escape returns focus to the row. An unknown `item` opens nothing.
  - After a deletion focus is on the row now at that place, or the view's title.
  - Decisions: agent proposals first and marked, with the title of the one replaced; Keep and Dismiss on the row; the decision form finds one requirement among 500 by typing.
  - `code-graph` off: no Rules link, and `list=rules` shows Requirements.
  - axe: no serious violation in each view and with a sheet open.
- [ ] **Step 2: Run, see them fail** — `pnpm --filter @coreloom-uml/web exec playwright test e2e/design-tab.spec.ts`
- [ ] **Step 3: Implement**, moving the existing JSX of `RequirementItem`, `DecisionItem`, `Proposal` and `RequirementLinks` into the sheets rather than writing it again.
- [ ] **Step 4: Run the three specs, lint and types. Commit** — `feat(web): split the Design tab into views with filters and side sheets`

At this commit, Rules and Review show today's components in their new view: nothing is out of reach.

### Task 6: Runs in dialogs, and the Review view

**Files:**
- Create in `apps/web/src/design/`: `review-view.tsx`, `run-dialog.tsx`
- Modify: `code-rules.tsx`, `requirement-review.tsx`, `design-review.tsx`, `ai-run-progress.tsx`, `design-tab.tsx`, `messages.ts`
- Test: `e2e/{requirement-verdicts,code-rules,design-tab}.spec.ts`

**Interfaces**
- Consumes: `scope`, `upToDate` (Task 3), `reviewCount` (Task 4)
- Produces:
  - `<RunDialog open onOpenChange title description>` around the existing `RunSetup` and `ReviewSetup`; it closes when the run is queued and stays open with the reason when refused
  - `<AiRunProgress>` on one line: state, counted, spending, Stop
  - `useModelDesignReview` called once in `DesignTab`, passed to `ReviewView`

- [ ] **Step 1: Failing browser tests**
  - The three groups in the spec's order; an open `not_met` and a stale `met` are listed and counted, a current `met` is not; `handled` shows done and dismissed ones; unreadable requirements listed with the reason.
  - 300 record findings of 2 kinds: 2 folded lines with counts, absent from the view's counter.
  - Done, Dismiss, and Judge again on a stale one, which starts a run on that id alone.
  - "Judge the requirements" says how many are up to date; "judge all again" sends `scope: 'all'` and changes the estimate; nothing pending offers only that choice.
  - No provider: the button leads to `/settings`. A run under way holds both buttons and says why. The last run's result stays after a reload.
  - A review of the views keeps its progress after going to Decisions and back.
- [ ] **Step 2: Run, see them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run the specs, lint and types. Commit** — `feat(web): gather findings in a Review view and run settings in dialogs`

### Task 7: Rules to sort, by batch

**Files:**
- Create in `apps/web/src/design/`: `rules-view.tsx`, `rule-sheet.tsx`
- Modify: `design-tab.tsx`, `messages.ts`, `e2e/fixtures/code-rules.ts` (a builder of N rules)
- Delete: `code-rule-list.tsx`, `useDeleteAllRuleProposals`. The API's delete-all route stays: it is public.
- Test: `e2e/code-rules.spec.ts`

**Interfaces**
- Consumes: `WindowList`, `DesignFilters` (Task 5), `RunDialog` (Task 6), the selection functions and batch hooks (Task 4), `rulesByModule` (existing), `ActionBar` with `position="fixed"`

- [ ] **Step 1: Failing browser tests**
  - 500 rules in 5 modules: fewer than 80 rows drawn; a module folds; its checkbox selects its rules and is mixed when some are; "select all" takes only what the filters show; Shift + click takes a range.
  - Changing a filter lowers the count in the bar to the rules still shown.
  - 2 rules accepted in **one** request with their ids; the message names requirements added, links left out and rules already handled when there are any; the selection is empty.
  - Room for 1 and 2 selected: Accept disabled, the bar says to deselect 1, Delete still works. A 409 says nothing was accepted, keeps the selection and reads the lists again.
  - Delete asks first with the number. Accept asks only when the selection holds risky rules, with their number.
  - Risk and older-commit marks on the row, explained in the sheet; the general warning shown once; Accept and Delete in the sheet.
  - Module names shown with a provider without opening the dialog, keys without one.
  - Keyboard alone: filter, select, accept, and focus lands on the row now at that place or on the title. Escape empties the selection.
  - 390 px: the bar covers neither the last row nor the toasts; no sideways scroll of the page.
  - axe with 60 rules and a selection.
- [ ] **Step 2: Run, see them fail**
- [ ] **Step 3: Implement.** Selection, folded modules and the range's anchor are component state; what is selected is `keepVisible(selected, visible)` at render, never an effect. Folding a module does not deselect.
- [ ] **Step 4: Run the specs, lint and types. Commit** — `feat(web): sort the rules found in the code by batch`

### Task 8: Documentation, measures and the whole check

**Files:**
- Create: `.changeset/design-tab-large-projects.md` (`@coreloom-uml/api` and `@coreloom-uml/web`, minor)
- Modify: `docs/features.md` ("At most a hundred of each": 500 requirements, 100 decisions; the two routes; what a run judges by default), `docs/screenshots/design.png`, the README's `alt` if it no longer fits, comments saying "at most a hundred"

- [ ] **Step 1:** `grep -rniE "at most a hundred|100 requirements" apps packages docs README.md --include=*.ts --include=*.tsx --include=*.md` leaves only decisions and dated plans or specs.
- [ ] **Step 2: Measure** the page height and the rows drawn at 1280 and 390 px with 15 requirements, 6 decisions and 60 rules (before: 17,817 and 26,827 px), then with 500 rules; the batch of 500 from Task 2; INP of a keystroke in the search with 500 rules at 4x CPU slowdown (budget 200 ms).
- [ ] **Step 3: Look at** each view in light and dark at 390 and 1280 px with 0, 60 and 500 rules: no console error or warning.
- [ ] **Step 4: Run** `pnpm lint`, `pnpm check-types`, `pnpm test`, `pnpm build` and `pnpm --filter @coreloom-uml/web test:e2e`; report every failure as it is.
- [ ] **Step 5: Commit** — `docs: describe the Design tab's views and its new limits`

Then the review by `code-reviewer`, the owner's word on it, and the pull request.

## Order

Tasks 1, 2 and 3 are the API's, in that order. Task 4 needs their types. 5, 6 and 7 follow in order:
each leaves a tab that works. The bottleneck that remains is the project's row lock held by a batch.
