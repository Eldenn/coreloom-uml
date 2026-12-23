# Model calls of Code and Design as jobs — Implementation Plan (phases 1 and 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The rules found in the code and the requirement verdicts run as queued jobs tracked in
`ai_runs`; rule proposals are stored until the owner accepts or deletes them.

**Architecture:** One `ai_runs` table and service (`app/ai-runs/`), one job per kind on a new `ai`
queue. A job creates and ends its own `requirement_reviews` row (`ai_run_id` set) and reuses the
existing session machinery unchanged in spirit: `openReview`, `runReviewCall`, `reserveCall` /
`settleCall`, `readInReviewSandbox`, `endReview`, `proposeRulesInReview`, `judgeInReview`. The web
starts a run, polls it while active, and reads the results from their tables.

**Tech Stack:** AdonisJS 6, Lucid, `@nemoventures/adonis-jobs` (BullMQ), Japa, React + TanStack
Query, Tuyau, Playwright.

**Spec:** `docs/plans/2026-12-21-ai-jobs.md`

## Global Constraints

- Work in the worktree `/home/eldenn/projects/coreloom-uml-ai-jobs` (branch `feat/ai-jobs`); commits authored `Matthieu Chane <matthieu.chanewenc@gmail.com>`, no AI attribution anywhere (AGENTS.md "Authorship").
- `apps/api` file names kebab-case, jobs end in `_job.ts`, migrations `<timestamp>_<kebab>.ts`; domain folder `app/ai-runs/`.
- Literals of a finite domain as `as const` objects: `AiRunKind`, `AiRunStatus`, `AiRunOutcome` in `app/ai-runs/constants/ai-runs.ts`.
- Inputs in `validators/ai-runs-input.ts` (`startRunInput`), outputs in `validators/ai-runs-output.ts` (`AiRunOutput`); same for `code-rule-proposals-input/-output.ts`.
- Typed response helpers only; regenerate and commit `apps/api/.adonisjs/client/registry/` after route changes.
- Job data `{ runId: number }` only; credential resolved in `process()` via `userLanguageModel` (already inside `runReviewCall`). `attempts: 1`. Queue name `ai` (`AI_QUEUE`).
- Hard limit of a run: `AI_RUN_LIMITS.hardLimitMs = 7_200_000` (2 h). Stored rule proposals per project: `CODE_RULE_PROPOSAL_LIMITS.perProject = 500`. Default cap: `REQUIREMENT_REVIEW_CAP.defaultUsd` (5).
- Logs: ids, counts, tokens, cost, durations, reasons. Never a module key, path, code key, statement or source.
- Every user-facing string in `apps/web/src/messages.ts` (`en` and `fr`).
- A `.changeset/*.md` file is required (memory: changeset-required).

## Review Focus

1. A run whose worker dies mid-run: the row must not stay `running` forever and the sandbox must be killed (Task 4 sweep test).
2. A browser verdict session opened while a rules job runs (between phases 1 and 2): must answer 409, not silently end the job's session (Task 3 test).
3. Cancel during a run: the current call finishes, no new module starts, the sandbox is killed, status `cancelled` (Task 3 test).
4. The 500 proposals bound reached mid-run: stored up to 500, run `done` with outcome `proposals_full` (Task 3 test).
5. Accepting a proposal whose code keys are no longer in the newest map: requirement created, only present keys linked, `leftOut` counted (Task 2 test).

---

### Task 1: `ai_runs` — table, model, service, routes, queue

**Files:**
- Create: `apps/api/database/migrations/1736570000000_create-ai-runs-table.ts`
- Create: `apps/api/app/ai-runs/constants/ai-runs.ts`, `models/ai-run.ts`, `services/ai-runs.ts`, `controllers/ai-runs-controller.ts`, `validators/ai-runs-input.ts`, `validators/ai-runs-output.ts`
- Modify: `apps/api/start/routes.ts`, `apps/api/config/queue.ts` (`[AI_QUEUE]: { globalConcurrency: 3 }`), `apps/api/package.json` (`queue:work` adds `--queues=ai`), `infra/docker-compose.staging.yml` and `infra/docker-compose.production.yml` (`queue-worker` adds `--queues=ai`, `LLM_KEYS_ENCRYPTION_KEYS`, `CLAUDE_CODE_HOME=/data/claude` on a `tmpfs`, same as `api`), `WATCHED_QUEUES` (add `AI_QUEUE`)
- Test: `apps/api/tests/functional/ai-runs/ai-runs.spec.ts`

**Interfaces:**
- Produces:
  - `AiRunKind = { CodeRules: 'code_rules', RequirementVerdicts: 'requirement_verdicts' } as const`
  - `AiRunStatus = { Queued: 'queued', Running: 'running', Done: 'done', Failed: 'failed', Cancelled: 'cancelled' } as const`; `ACTIVE_RUN_STATUSES = ['queued', 'running']`
  - `AiRunOutcome` (reason codes): `interrupted`, `time_limit`, `proposals_full`, `cap_reached`, `provider_failed`, `provider_problem`, `github_access`, `github_unreachable`, `clone_failed`, `sandbox_unavailable`, `no_map`, `no_repository`, `no_commit`, `too_many_reviews`, `busy`, `error`
  - `AI_RUN_LIMITS = { hardLimitMs: 7_200_000, listed: 10 } as const`
  - Model `AiRun`: `id, userId, projectId, kind, status, providerKind, providerModel, capUsd: number|null, params: Record<string, unknown>, progressDone, progressTotal, outcome: string|null, cancelRequestedAt, startedAt, endedAt, createdAt, updatedAt`
  - `startRun(project: Project, input: { kind; params; provider: {kind; model}; capUsd?: number }, job: (runId: number) => Promise<void>): Promise<AiRun | 'run_in_progress'>` — inserts the row (partial unique index catches a race → `run_in_progress`), then dispatches via `job`
  - `activeReviewRun(projectId: number): Promise<AiRun | null>`
  - `requestCancel(run: AiRun): Promise<void>`; `cancelRequested(runId: number): Promise<boolean>`
  - `markRunning(runId, total)`, `advance(runId, done)`, `finishRun(runId, status, outcome?)` (targeted updates, never overwrite an ended row)
  - `serializeRun(run: AiRun): AiRunOutput`
  - Routes (session only, `middleware.auth()`, owner via `findOwnedProject`/404): `GET /projects/:id/ai-runs?kind=` (latest `listed`, newest first), `POST /ai-runs/:id/cancel` (204; 409 when ended). Starting a run is per-kind (Tasks 3, 6), not a generic route.

- [ ] **Step 1: Migration.** Columns as the model; `project_id` FK `ON DELETE CASCADE`, `user_id` FK cascade; `params jsonb not null default '{}'`; partial unique index `ai_runs_one_active_per_project` on `(project_id) where status in ('queued','running')` with a `ponytail:` comment (one active run per project whatever the kind, since both kinds hold the project's one review session; give it a `lane` column when a kind that needs no sandbox joins).
- [ ] **Step 2: Failing tests** in `ai-runs.spec.ts`:
  - `test('lists the runs of a project, newest first, owner only')` — two rows inserted, `GET` answers both with `status`, `progress: { done, total }`, `outcome`; another account gets 404.
  - `test('cancel marks the request; an ended run answers 409')` — `POST /ai-runs/:id/cancel` sets `cancelRequestedAt`; on a `done` run answers 409.
  - `test('startRun refuses a second active run in a project')` — call `startRun` twice with a no-op `job`, second answers `'run_in_progress'`.
- [ ] **Step 3:** Run `pnpm --filter @coreloom-uml/api test -- --files tests/functional/ai-runs/ai-runs.spec.ts`; expect failures.
- [ ] **Step 4:** Implement the files listed; config and compose changes.
- [ ] **Step 5:** Tests pass; `pnpm --filter @coreloom-uml/api check-types` passes.
- [ ] **Step 6:** Commit `feat(api): ai_runs, the runs of the owner's model as jobs`.

### Task 2: `code_rule_proposals` — table, routes, accept

**Files:**
- Create: migration `1736570000001_create-code-rule-proposals-table.ts`; `apps/api/app/requirement-verdicts/models/code-rule-proposal.ts`, `services/code-rule-proposals.ts`, `controllers/code-rule-proposals-controller.ts`, `validators/code-rule-proposals-output.ts`; constant `CODE_RULE_PROPOSAL_LIMITS = { perProject: 500 } as const` in `constants/requirement-reviews.ts`
- Modify: `apps/api/start/routes.ts`
- Test: `apps/api/tests/functional/requirement-verdicts/code-rule-proposals.spec.ts`

**Interfaces:**
- Consumes: `createRequirement(project, fields, client?)`, `linkByHand(requirement, codeKey)`, `latestReadyCodeMap(projectId)`, `readLinkableMap(codeMap)` (its `nodes` map of code keys), `evidenceUrl(repositoryUrl, commit, item)`.
- Produces:
  - Model `CodeRuleProposal`: `id, projectId, userId, aiRunId: number|null, moduleKey, statement, category, priority, evidence: {path; fromLine; toLine}[], codeKeys: string[], commit, repositoryUrl, createdAt`
  - `storeRuleProposals(run: AiRun, review: RequirementReview, moduleKey: string, proposals: RuleProposal[]): Promise<{ stored: number; full: boolean }>` — counts the project's proposals and stores up to `perProject`
  - `storedStatements(projectId: number): Promise<string[]>`
  - `acceptRuleProposal(proposal, project): Promise<{ requirement; linked: number; leftOut: number } | 'full'>` — in one transaction: `createRequirement` then delete the proposal; after commit, `linkByHand` for each key present in the newest ready map's nodes (`leftOut` = keys absent or `full` answers)
  - Routes (session, flags `codeRulesEnabled`, owner 404): `GET /projects/:id/code-rule-proposals` (all, ordered by `moduleKey, id`, each with `evidence[].url`), `DELETE /code-rule-proposals/:id` (204), `DELETE /projects/:id/code-rule-proposals` (204), `POST /code-rule-proposals/:id/accept` (201 `{ requirementId, linked, leftOut }`; 409 `REQUIREMENTS_FULL` when the project is full)
- [ ] **Step 1: Migration**: FKs `project_id`, `user_id` cascade, `ai_run_id` `SET NULL`; `evidence jsonb`, `code_keys jsonb`; index on `project_id`.
- [ ] **Step 2: Failing tests:**
  - `test('lists stored proposals with evidence links; another account reads 404')`
  - `test('delete one and delete all')`
  - `test('accept creates the requirement, links the keys still in the newest map, deletes the proposal')` — two keys, one absent from the map → `linked: 1, leftOut: 1`, `Requirement` exists, proposal gone.
  - `test('accept at the requirements limit answers 409 and keeps the proposal')`
  - `test('storeRuleProposals stops at 500')` — 499 stored, store 3 → `{ stored: 1, full: true }`.
- [ ] **Step 3:** Run, expect failures. **Step 4:** Implement. **Step 5:** Pass + `check-types`.
- [ ] **Step 6:** Commit `feat(api): rule proposals are stored until the owner keeps or deletes them`.

### Task 3: `ProposeCodeRulesJob` and the start route

**Files:**
- Create: `apps/api/app/jobs/propose-code-rules_job.ts`; migration `1736570000002_add-ai-run-to-requirement-reviews.ts` (`ai_run_id` FK `SET NULL`, nullable)
- Modify: `app/requirement-verdicts/models/requirement-review.ts` (`aiRunId`), `services/review-spend.ts` (`reviewExpired`: a run's session expires at `AI_RUN_LIMITS.hardLimitMs`, others at `maxAgeMs`), `services/requirement-reviews.ts` (`openReview` takes `aiRunId?: number`), `services/propose-rules-in-review.ts` (`existing` = requirement statements + `storedStatements`), `controllers/requirement-rule-proposals-controller.ts` (`modules` reads the newest ready map, no session; `store` removed; new `start`), `controllers/requirement-reviews-controller.ts` (`store` answers 409 `run_in_progress` while `activeReviewRun`), `start/routes.ts` (remove `POST /requirement-reviews/:id/rule-proposals`; add `POST /projects/:id/code-rule-runs`)
- Test: `apps/api/tests/functional/requirement-verdicts/code-rules.spec.ts` (rewrite the pass cases onto the job), `apps/api/tests/unit/jobs/propose-code-rules-job.spec.ts`

**Interfaces:**
- Consumes: Task 1 service, Task 2 `storeRuleProposals`, `openReview(project, codeMap, target, provider, capUsd, user, aiRunId)`, `proposeRulesInReview({ review, moduleKey, provider, locale, user, startedAt })`, `endReview(review)`, `sourceCommit(codeMap)`, `latestReadyCodeMap`.
- Produces:
  - `POST /projects/:id/code-rule-runs` body `{ moduleKeys: string[] (1..RULE_PASS_LIMITS.modulesPerReview), provider, capUsd?, locale? }` → 201 `AiRunOutput`; 409 `run_in_progress`; 422 cap below one call (`minCapUsd`), provider problems as today (checked with `userLanguageModel` before queuing); 409 `no_map`/`no_repository`/`no_commit`.
  - `ProposeCodeRulesJob` (`defaultQueue = AI_QUEUE`, data `{ runId }`): `markRunning(total = moduleKeys.length)`; opens the review (`aiRunId`), outcome on refusal mapped to `AiRunOutcome`; for each module in order: stop if `cancelRequested` (status `cancelled`) or past `hardLimitMs` (`failed`, `time_limit`); `proposeRulesInReview(startedAt = performance.now())`; `proposed` → `storeRuleProposals` (full → `done`, `proposals_full`, stop); refusal `module_not_found`/`nothing_read` → skip; `cap_reached` → `done`, `cap_reached`, stop; `sandbox_gone` → one `reopenReview`, then retry the module once, else `failed`, `sandbox_unavailable`; provider outcomes → `failed` with `provider_failed`/`provider_problem`; `advance` after each module; `endReview` in `finally`; any throw → `failed`, `error` (logged by error name).
- [ ] **Step 1: Failing tests** (fake sandbox `useFakeSourceSandbox`, `MockLanguageModelV4`, as the current spec; run the job with `new ProposeCodeRulesJob().process()` after the route, data from the created run):
  - `test('a run stores the cleaned proposals of each module and ends done; nothing of the source leaves')` — SENTINEL absent from rows (but proposals), logs and answers; `progress.done === total`; review row ended, sandbox killed.
  - `test('a rule already stored as a proposal is not stored twice')`
  - `test('cancel: no module starts after the request; run cancelled; sandbox killed')`
  - `test('the cap stops the run done with cap_reached')`
  - `test('500 proposals: run done with proposals_full')`
  - `test('opening a browser review session while a run is active answers 409 run_in_progress')`
  - `test('a second run while one is active answers 409')`
  - `test('each flag off answers 404; another account reads 404')`
  - keep the existing cases on cap reservation, slot sharing and provider failure, adapted to the job.
- [ ] **Step 2:** Run, expect failures. **Step 3:** Implement. **Step 4:** Pass + `check-types` + `pnpm --filter @coreloom-uml/api lint`.
- [ ] **Step 5:** Regenerate the Tuyau registry (`node ace serve` hooks or the assembler command used by the repo) and commit it.
- [ ] **Step 6:** Commit `feat(api): rules found in the code run as a job`.

### Task 4: Interrupted runs and the review sandbox sweep

**Files:**
- Modify: `apps/api/app/jobs/prune-requirement-review-sandboxes_job.ts`
- Test: `apps/api/tests/unit/requirement-verdicts/` (existing prune spec, or create `prune-review-sandboxes.spec.ts`)

**Interfaces:**
- The sweep's "too old" filter: `createdAt < now - maxAgeMs` only for rows with `aiRunId` null; for run sessions, `createdAt < now - hardLimitMs`, or the run no longer active.
- The sweep ends `ai_runs` rows still `queued`/`running` with `createdAt < now - hardLimitMs` as `failed`, outcome `interrupted`.
- [ ] **Step 1: Failing tests:** `test('a running run's session older than maxAgeMs keeps its sandbox')`; `test('a run past the hard limit is ended interrupted and its sandbox killed')`.
- [ ] **Step 2:** Run, fail. **Step 3:** Implement. **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(api): the review sweep ends interrupted runs`.

### Task 5: Web — rules found in the code, from a run

**Files:**
- Create: `apps/web/src/lib/ai-runs.ts`, `apps/web/src/design/ai-run-progress.tsx`
- Modify: `apps/web/src/lib/code-rule-passes.ts` (replace the loop with `useStartCodeRuleRun`, `useCodeRuleProposals`, `useAcceptRuleProposal`, `useDeleteRuleProposal`, `useDeleteAllRuleProposals`), `apps/web/src/design/code-rules.tsx`, `code-rule-list.tsx` (Accept / Delete / Delete all on stored rows, commit shown when it differs from the newest map's), delete `code-rule-session.tsx` and the session parts of `code-rule-status.tsx`, `apps/web/src/lib/code-rules.ts` (drop `addRules`, `answeredAfter`, `passesAffordable`, `SessionRefusal` once unused; keep and test the rest), `apps/web/src/messages.ts`, `apps/web/src/lib/queue-jobs.ts` (`refreshedBy` for `ProposeCodeRulesJob`), `jobs.names` in messages
- Test: `apps/web/src/lib/code-rules.test.ts`, `apps/web/e2e/code-rules.spec.ts` (create or adapt)

**Interfaces:**
- `useAiRuns(projectId: number, kind: AiRunKind)` — `useQuery`, `refetchInterval: 3000` while the newest run is `queued`/`running`; when it leaves those, invalidates `['code-rule-proposals', projectId]` (or the verdicts' keys for Task 7).
- `useCancelRun()`; `AiRunProgress({ run })` shows state, `done/total`, spend outcome copy and a Stop button.
- Screen: module picker + cap + "Start" (no session copy); while a run is active the picker is disabled and the progress shows; below, the stored proposals by module with Accept, Delete and "Delete all" (confirmed). The notice "Ces propositions ne vivent que dans cette page…" is removed; new copy: proposals are kept until accepted or deleted.
- [ ] **Step 1: Failing tests:** e2e `test('a run started shows its progress, then the stored proposals')`, `test('a proposal deleted disappears; delete all asks first')`, `test('reloading the page keeps the proposals')` (mock API answers from fixtures); unit tests for any pure helper kept.
- [ ] **Step 2:** Run `pnpm --filter @coreloom-uml/web exec playwright test e2e/code-rules.spec.ts`, fail. **Step 3:** Implement. **Step 4:** Pass; `pnpm --filter @coreloom-uml/web check-types lint test`.
- [ ] **Step 5:** Commit `feat(web): rules found in the code come from a job and stay`.

### Task 6: `JudgeRequirementsJob` (phase 2, API)

**Files:**
- Create: `apps/api/app/jobs/judge-requirements_job.ts`
- Modify: `app/requirement-verdicts/controllers/requirement-reviews-controller.ts` (new `POST /projects/:id/verdict-runs` body `{ requirementIds?: number[], provider, capUsd? }`, default the `estimate`'s `requirementIds`; remove `store`, `reopen`, `judge` routes and the 409 of Task 3), `start/routes.ts`
- Test: `apps/api/tests/functional/requirement-verdicts/requirement-verdicts.spec.ts`, `review-session.spec.ts` (move the session cases to the job)

**Interfaces:**
- Consumes: Task 1, Task 3's job shape, `judgeInReview` (its current exported entry in `services/judge-in-review.ts`; call it as the `judge` route did).
- Job: same loop as Task 3 over `requirementIds` (`no_links`/`nothing_read` skip, `cap_reached` stop `done`, `sandbox_gone` one reopen, provider failure `failed`), verdicts stored by `judgeInReview` as today.
- [ ] **Step 1: Failing tests:** `test('a verdict run judges each requirement and stores its verdict')`, `test('cancel stops before the next requirement')`, `test('a run and a rules run cannot run at once in a project')`, plus the existing verdict cases (stale, cleaning, cap, provider) driven through the job.
- [ ] **Step 2:** Fail. **Step 3:** Implement. **Step 4:** Pass + `check-types` + registry regenerated.
- [ ] **Step 5:** Commit `feat(api): requirement verdicts run as a job`.

### Task 7: Web — verdicts from a run (phase 2)

**Files:**
- Modify: `apps/web/src/design/requirement-review.tsx`, `apps/web/src/lib/requirement-verdicts.ts` (drop `openReview`, `endReview`, `settleItem`, the loop), `apps/web/src/lib/requirement-review.ts` (drop `nextStep`, `reopenStep`, `openStop` and their tests), `messages.ts`, `queue-jobs.ts`
- Test: `apps/web/e2e/requirement-review.spec.ts`

**Interfaces:** `useAiRuns(projectId, 'requirement_verdicts')`, `AiRunProgress`; Start sends `{ provider, capUsd }`.
- [ ] **Step 1: Failing e2e:** `test('starting a review shows its progress, then the verdicts')`, `test('a rules run in progress disables the review start')`.
- [ ] **Step 2:** Fail. **Step 3:** Implement. **Step 4:** Pass + web checks.
- [ ] **Step 5:** Commit `feat(web): verdicts come from a job`.

### Task 8: Docs, changeset, full checks

**Files:**
- Modify: `AGENTS.md` (Requirement verdicts: sessions are internal to jobs, rules stored in `code_rule_proposals`, no browser loop, `ai_runs`; the queue lists of workers include `ai`), `.changeset/<name>.md` (minor for api and web)
- [ ] **Step 1:** Edit AGENTS.md paragraphs that say proposals are "answered and never stored" and that loops run from the browser.
- [ ] **Step 2:** Run `pnpm check-types`, `pnpm lint`, `pnpm --filter @coreloom-uml/api test`, `pnpm --filter @coreloom-uml/web test:e2e`, `node scripts/check-agent-files.mjs`; all pass.
- [ ] **Step 3:** Commit `docs: AGENTS.md covers runs as jobs and stored rule proposals`.
