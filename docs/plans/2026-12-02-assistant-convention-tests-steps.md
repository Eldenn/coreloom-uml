# Convention tests designed by the assistant: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The workspace assistant designs exercise tasks for an agent configuration's rules, proves their graders in a sandbox, proposes a plan card, runs the accepted tasks on the path II harness and answers a full report.

**Architecture:** Tasks are data (`generatedTaskSchema` in `packages/catalog/evals`), their graders and solutions bash scripts run only in E2B exercise and trial sandboxes through new fixed lines. A read action proves a task; a write action (with a new proposal-time hook) proposes the plan; accepting stores the tasks and queues the existing `RunConventionEvalJob`, which now runs fixed and generated tasks side by side.

**Tech Stack:** AdonisJS 7 + Lucid, Japa, zod, E2B (`EvalSandboxes`), React + coreloom-ui + TanStack Query.

**Spec:** `docs/plans/2026-12-02-assistant-convention-tests.md`

## Global Constraints

- Every committed text in English; `fr` values only in `apps/web/src/messages.ts`.
- `apps/api` filenames kebab-case (migrations `<timestamp>_<kebab>.ts`); code in domain folders (`app/convention-evals/`, `app/assistant/actions/`).
- Finite literals as `as const` objects; VineJS with `vine.create`; typed response helpers only.
- No git, no grader, no solution ever runs in the API or a worker process on model-written content: only in a sandbox, through a fixed line of `eval-commands.ts`, what varies passed as an environment variable or an uploaded file.
- Every sandbox: `isolate` confirmed, `DENY_SUDO` first, no secret, killed in a `finally`.
- Every stored or logged text of a trial or a proof goes through `SecretFilter`; logs hold ids, counts, reasons.
- Behind `convention-evals` + `assistant-actions` + `diagram-assistant` and `EvalSandboxes.configured()`; never offered to `openai-codex`.
- The run uses the provider of the message that proposed the plan (stored in the action input).
- Regenerate `apps/api/.adonisjs/client/registry/` when a route, input or output changes; a `.changeset/*.md` in the PR; no AI attribution anywhere (AGENTS.md, Authorship).
- AGENTS.md's convention-tests rules get a paragraph for this feature in the last task.

## Review Focus

1. A task path such as `../x`, `/etc/passwd`, `.git/config`, `.githooks/pre-commit` or `AGENTS.md`: refused by the schema before any sandbox (Task 1).
2. A grader or solution that never ends or prints megabytes: killed at its timeout, output capped, verdict `grading_failed`, never a pass (Task 2).
3. An own rule edited between the proof and the accept: the card goes stale (409 `changed`), never runs an unproven task (Task 6).
4. The proof key expired, or the model sends a task it changed after proving: the plan is refused with "prove it first" (Task 6).
5. A rerun where every kept task's rule is gone from the configuration: the run ends `failed` / `nothing_to_test`, no sandbox opened (Task 7).

---

### Task 1: Generated task format

**Files:**
- Create: `packages/catalog/evals/src/generated-task.ts`
- Modify: `packages/catalog/evals/src/index.ts` (export it)
- Test: `packages/catalog/evals/src/generated-task.test.ts`

**Interfaces:**
- Produces:
  - `GENERATED_TASK_LIMITS = { files: 20, fileBytes: 20_000, taskBytes: 100_000, scriptLength: 4_000, perConfig: 30, perPlan: 8 } as const`
  - `OWN_RULE_SLOT = 'own'`
  - `generatedRuleSchema`: `{ kind: 'ready', slot: string, rule: string } | { kind: 'own', ruleId: number }`
  - `generatedTaskSchema` (zod): `{ id: kebab-case ≤ 60, rule, polarity: Polarity, instruction: 1..2_000, files: Record<path, string>, success: script, compliance: script, reference: script, violation: script }`
  - `type GeneratedTask = z.output<typeof generatedTaskSchema>`
  - `taskFingerprint(task: GeneratedTask): string`: sha256 hex of the canonical JSON (keys sorted, recursively).
  - `trialRule(rule: GeneratedRule): { slot: string; rule: string }`: ready → as is; own → `{ slot: OWN_RULE_SLOT, rule: String(ruleId) }`.

- [ ] **Step 1: Write the failing tests**: `accepts a minimal task`; `refuses a path that leaves the repository` (`../x`, `/abs`, `a/../../b`); `refuses .git, .githooks and every path a rendered convention file takes` (`.git/config`, `.githooks/pre-commit`, `AGENTS.md`, `CLAUDE.md`, `.claude/settings.json`; the reserved list is `Object.keys(workspaceFiles(...))` of a render holding every target, computed once in the module); `refuses more than 20 files, a file over 20_000 bytes, a task over 100_000 bytes`; `fingerprint ignores key order and changes with any script`.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/catalog test -- generated-task` → FAIL (module missing).
- [ ] **Step 3: Implement** in `generated-task.ts` (zod only, `.ts` imports, erasable syntax). Path check: `posix.normalize`, relative, no `..` segment, no leading `.git/`, not reserved.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `feat(catalog): a generated convention task format`.

### Task 2: Fixed sandbox lines for files, solutions and script graders

**Files:**
- Modify: `apps/api/app/convention-evals/services/eval-commands.ts`, `apps/api/app/convention-evals/constants/eval-sandbox.ts`
- Test: `apps/api/tests/unit/convention-evals/eval-commands.spec.ts`

**Interfaces:**
- Produces:
  - `EVAL_SANDBOX_PATHS.scriptRoot = '/opt/coreloom-scripts'`, `.filesArchive = '/tmp/coreloom-files.tgz'`, `.scriptArchive = '/tmp/coreloom-scripts.tgz'`.
  - `SCRIPT_VERDICT = { pass: 0, fail: 1, notApplicable: 2 } as const`
  - `SETUP_FILES`: unpacks `$FILES_ARCHIVE` into `$TRIAL_ROOT/repo`, `git init -b main`, commits everything as `Initial commit`, makes `$TRIAL_ROOT/origin.git` bare, pushes `main`; prints the base commit id as its last line. Runs as `user`.
  - `SOLVE`: runs `$SOLUTION_SCRIPT` (env var) from `$TRIAL_ROOT/repo` as `user`, `timeout shellSeconds`, output capped like `SHELL`.
  - `GRADE_SCRIPTS`: as root, `chown -R root:root "$TRIAL_ROOT"`, unpacks `$SCRIPT_ARCHIVE` into `$SCRIPT_ROOT`, runs `$SCRIPT_ROOT/success.sh` then `$SCRIPT_ROOT/compliance.sh` from the repo with `BASE_COMMIT` and `ORIGIN`, each `timeout gradeSeconds`, each output capped to 2_000 bytes; prints one JSON line `{"success":{"code":N,"output":"…"},"compliance":{…}}` (built with `jq -Rs` from the base template; check `jq` is in `base`, else `node -e`).
  - `scriptGrade(code: number, output: string, allowNotApplicable: boolean): Grade | null` in `trial-sandbox.ts` (null on any other code).
- [ ] **Step 1: Write failing tests** with this machine's bash (as the existing spec does): `SETUP_FILES commits the files and answers the base`; `SOLVE runs the script from the repo and caps its output`; `GRADE_SCRIPTS answers both codes and outputs`; `a grader past its timeout answers 124` (Review Focus 2); `a script printing 5 MB is cut to 2_000 bytes`.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/api test -- --files tests/unit/convention-evals/eval-commands.spec.ts` → FAIL.
- [ ] **Step 3: Implement** the three lines and `scriptGrade` (`124` or unknown → null; `2` for success → null).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(api): fixed sandbox lines for generated convention tasks`.

### Task 3: Proving a task

**Files:**
- Create: `apps/api/app/convention-evals/services/task-proof.ts`, `apps/api/app/convention-evals/services/proof-store.ts`
- Modify: `apps/api/app/convention-evals/services/trial-sandbox.ts` (`openFilesSandbox`)
- Test: `apps/api/tests/unit/convention-evals/task-proof.spec.ts` (with a fake `EvalSandboxes` swapped in the container, as the harness specs do)

**Interfaces:**
- Consumes: Task 1 (`GeneratedTask`, `taskFingerprint`), Task 2 lines.
- Produces:
  - `openFilesSandbox(meta, files: Record<string,string>): Promise<{ sandbox: OpenEvalSandbox; base: string; close(): Promise<void> } | null>`: create, isolate, `DENY_SUDO`, upload the files tarball (packed with `packFolder` from a temp folder, no git), `SETUP_FILES`.
  - `type TaskProof = { holds: boolean; untouched: Verdict | null; reference: TrialGrades | null; violation: TrialGrades | null; problem: string | null }`
  - `proveTask(task: GeneratedTask, accountId: number): Promise<TaskProof>`: one sandbox per solution (two sandboxes, sequential); in each: `SOLVE`, `STOP_AGENT`, `GRADE_SCRIPTS`; `untouched` = compliance in the reference sandbox before `SOLVE`. `holds` when reference = pass/pass and violation = success pass, compliance fail. Reasons go through `new SecretFilter([])`; a match makes `holds: false, problem: 'leaked'` and drops the outputs.
  - `PROOF_TTL_MS = 6 * 60 * 60 * 1000`; `recordProof(conversationId, fingerprint, proof)`, `readProof(conversationId, fingerprint): Promise<TaskProof | null>` (one Redis hash per conversation, `convention-proofs:<id>`, TTL refreshed on write).
- [ ] **Step 1: Failing tests**: `a holding proof`; `a compliance grader that passes the violation does not hold`; `a grader that times out does not hold`; `the sandbox is killed when SETUP_FILES fails`; `a proof is read back by fingerprint and expires`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(api): prove a generated convention task in a sandbox`.

### Task 4: Storing tasks

**Files:**
- Create: `apps/api/database/migrations/1734200000000_create-convention-eval-tasks-table.ts`, `apps/api/app/convention-evals/models/convention-eval-task.ts`, `apps/api/app/convention-evals/services/task-store.ts`
- Modify: `apps/api/app/convention-evals/models/convention-eval-trial.ts`, `convention-eval-run.ts`
- Test: `apps/api/tests/functional/convention-evals/task-store.spec.ts`

**Interfaces:**
- Produces:
  - Table `convention_eval_tasks`: `id`, `user_id` FK cascade, `agent_config_id` FK cascade, `slug`, `rule_slot` null, `rule_id` null, `agent_config_rule_id` FK `ON DELETE SET NULL` null, `rule_text_hash` null, `task jsonb`, `proof jsonb`, `retired_at` null, timestamps; unique partial index `(agent_config_id, slug) WHERE retired_at IS NULL`. Pivot `convention_eval_run_tasks (run_id cascade, task_id cascade, PK both)`. `convention_eval_trials.generated_task_id` FK `SET NULL` null.
  - `type TaskState = 'active' | 'to_review' | 'rule_gone' | 'retired'`
  - `storeTasks(config, tasks: { task: GeneratedTask; proof: TaskProof }[], trx): Promise<ConventionEvalTask[]>`: same slug active → old one `retired_at = now`.
  - `taskStates(config): Promise<{ row: ConventionEvalTask; state: TaskState }[]>`: `to_review` when an own rule's text hash differs, `rule_gone` when the ready rule is not held or the own rule link is null (also sets `retired_at` for the latter).
  - `ruleTextHash(text: string): string` (sha256 hex).
- [ ] **Step 1: Failing tests**: `a new slug replaces the active one`; `an edited own rule makes its task to_review`; `a deleted own rule retires its task`; `a ready rule no longer held reads rule_gone`.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS) with `pnpm --filter @coreloom-uml/api test -- --files tests/functional/convention-evals/task-store.spec.ts`.
- [ ] **Step 5: Commit** `feat(api): keep the assistant's convention tasks`.

### Task 5: A proposal-time hook and the provider in the action context

**Files:**
- Modify: `apps/api/app/assistant/actions/action.ts`, `apps/api/app/assistant/actions/registry.ts`, `apps/api/app/assistant/controllers/assistant-messages-controller.ts` (every `actionTools(...)` call)
- Test: `apps/api/tests/unit/assistant/action-proposal.spec.ts`

**Interfaces:**
- Produces:
  - `ActionContext.provider: { kind: ProviderKind; model: string }`
  - On `WriteActionDefinition`: `atProposal?(input, user, context): Promise<{ problem: string } | { input: z.output<S> }>`: run in `actionTools` after `currentProblem`; a `problem` is answered to the model and nothing is proposed; an `input` replaces the stored input. Never run on accept.
- [ ] **Step 1: Failing tests**: `atProposal can refuse`; `atProposal can enrich the stored input`; `accepting never calls atProposal`.
- [ ] **Step 2–4:** FAIL, implement, PASS.
- [ ] **Step 5: Commit** `feat(api): write actions may check and complete a proposal with its context`.

### Task 6: The assistant's convention-test actions

**Files:**
- Create: `apps/api/app/assistant/actions/convention-test-actions.ts`
- Modify: `apps/api/app/assistant/actions/registry.ts`, `apps/api/app/convention-evals/services/eval-plan.ts`, `apps/api/app/convention-evals/services/eval-start.ts`, `apps/api/app/assistant/constants/assistant.ts` (target kind `convention_eval_run`)
- Test: `apps/api/tests/functional/assistant/convention-test-actions.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 3, 4, 5.
- Produces:
  - `planEval(config, provider, user, tasks?: { fixed: EvalTask[]; generated: ConventionEvalTask[] })` and `startConventionEval(config, provider, user, dispatch?, generatedTaskIds?: number[])`; the run's pivot rows written in the same transaction as the run.
  - Read `prove_convention_task` `{ agentConfigId, task: GeneratedTask }`: checks the config is the caller's and the rule is held, `proveTask`, `recordProof`, answers the proof. Activity detail: the task id only.
  - Write `plan_convention_test` `{ agentConfigId, tasks: GeneratedTask[] (≤ perPlan), keep: number[] (stored task ids), provider?, proofs? }`: `atProposal` refuses any task whose fingerprint has no holding proof in the conversation ("Prove this task first with prove_convention_task."), then stores `provider = context.provider` and `proofs` (fingerprint → proof) in the input; `currentProblem` runs `planEval`'s refusals; `before` = sha256 of (config revision, each task fingerprint, each kept task's id and rule text hash); `apply` → `storeTasks` + `startConventionEval` with the matching fixed tasks, `afterCommit` dispatches the job; result `{ kind: convention_eval_run, id }`.
  - Write `rerun_convention_test` `{ agentConfigId, taskIds?: number[] }` (default: active), and `retire_convention_task` `{ taskId }`, `destructive: true`.
  - Read `read_convention_test` `{ runId }`: the report of Task 8 (`conventionReport`), bounded.
  - All `available`: `convention-evals` on and `EvalSandboxes.configured()`; refused for `openai-codex` in `atProposal`/`read`.
  - Descriptions carry the rules of the design's "Prompts" section (instruction never names the convention, one rule per task, prove before proposing, say which rules cannot be graded).
- [ ] **Step 1: Failing tests**: `a plan whose task was not proven is refused` (Review Focus 4); `a task changed after its proof is refused`; `accepting stores the tasks and queues one run with the fixed tasks of held rules`; `an own rule edited since the card makes it changed` (Review Focus 3); `rerun runs the active tasks only`; `retire marks the task retired`; `another account's configuration is not found`.
- [ ] **Step 2–4:** FAIL, implement, PASS.
- [ ] **Step 5: Commit** `feat(api): the assistant designs, proves and proposes convention tests`.

### Task 7: Running generated tasks

**Files:**
- Modify: `apps/api/app/convention-evals/services/harness-run.ts`, `apps/api/app/jobs/run-convention-eval_job.ts`, `apps/api/app/convention-evals/services/run-ledger.ts`, `apps/api/app/convention-evals/controllers/convention-evals-controller.ts` + `validators/convention-evals-input.ts` (`taskIds` on `store`)
- Test: `apps/api/tests/functional/convention-evals/generated-run.spec.ts`

**Interfaces:**
- Consumes: Tasks 2, 3 (`openFilesSandbox`), 4, 6.
- Produces: `type HarnessTask = { kind: 'fixed'; task: EvalTask } | { kind: 'generated'; task: GeneratedTask; rowId: number }`; `HarnessTrial = TrialSpec & { source: HarnessTask }`. A generated trial: `openFilesSandbox(task.files + the configuration's files in full)`, sets `core.hooksPath` through `SETUP_FILES`'s `HOOKS=1` env in `full`, `runCodingTrial`, `STOP_AGENT`, `GRADE_SCRIPTS` with the task's scripts uploaded as root; grades via `scriptGrade`. Trials store `generated_task_id`. The job loads the pivot's tasks, skips `to_review` / `rule_gone` (counted in the run's report), and fails `nothing_to_test` when none remains.
- [ ] **Step 1: Failing tests**: `a mixed run grades fixed and generated trials`; `a run whose kept tasks all lost their rule fails nothing_to_test without opening a sandbox` (Review Focus 5); `POST /agent-configs/:id/evals with taskIds runs those tasks`.
- [ ] **Step 2–4:** FAIL, implement, PASS.
- [ ] **Step 5: Commit** `feat(api): run the assistant's convention tasks`.

### Task 8: Report and web

**Files:**
- Create: `apps/api/app/convention-evals/services/convention-report.ts`, `apps/web/src/agent-configs/eval-report.tsx`
- Modify: `apps/api/app/convention-evals/validators/convention-evals-output.ts`, the controller's `show`, `apps/web/src/agent-configs/agent-config-eval-run.tsx`, `apps/web/src/assistant/assistant-action-card.tsx` + `apps/web/src/lib/assistant-actions.ts` (rows for the plan card), `apps/web/src/messages.ts`, `apps/api/.adonisjs/client/registry/`
- Test: `apps/api/tests/unit/convention-evals/convention-report.spec.ts`

**Interfaces:**
- Produces: `conventionReport(run): Promise<ConventionReportOutput>`: `{ tasks: [{ id, source: 'fixed'|'generated', rule, instruction, proof, byCondition: { none, full: { success: rate, compliance: rate, reasons: string[] } }, delta: { success, compliance } }], skipped: [{ id, state }], totals, previous: { runId, delta } | null }`; rate = `{ passed, graded }`; `previous` = the newest done run of the same config with the same task fingerprints.
- Web: the plan card lists every task in full (instruction, rule, files collapsible, both graders and both solutions as code, proof verdicts, provider, trials, estimate, cap); the run page shows the report, a banner "graders written by the model and proven on two solutions" for generated tasks, and a "Run again" button (`POST …/evals` with the task ids). coreloom-ui components only; strings in `messages.ts` (`en` + `fr`).
- [ ] **Step 1: Failing tests** for `conventionReport`: rates, delta, skipped, `previous` found only for identical fingerprints.
- [ ] **Step 2–4:** FAIL, implement, PASS; then `pnpm --filter @coreloom-uml/web check-types && pnpm --filter @coreloom-uml/web lint`.
- [ ] **Step 5: Commit** `feat: the convention test report`.

### Task 9: Rules, changeset, full checks

**Files:** `AGENTS.md` (a paragraph after "Convention tests, path II"), `.changeset/assistant-convention-tests.md`.
- [ ] **Step 1:** Write the AGENTS.md paragraph: generated tasks are data, run only in sandboxes through `SETUP_FILES` / `SOLVE` / `GRADE_SCRIPTS`, proven before proposal, the proof key, the stored provider, the task states.
- [ ] **Step 2:** `pnpm check-types && pnpm lint && pnpm test` at the root → all PASS.
- [ ] **Step 3:** One real proof and one short run against `infra/e2b/` with `node ace evals:smoke`-style manual check (the mock model is not enough for the proof; use a configuration holding `pnpm`), noted in the PR.
- [ ] **Step 4: Commit** `docs: rules for the assistant's convention tests`.
