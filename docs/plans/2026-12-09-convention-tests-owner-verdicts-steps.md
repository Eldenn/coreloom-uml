# Convention tests judged by the owner: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A convention test is planned through the assistant only, runs each task once without and once with the conventions on the harness, stores what the agent did with the model's opinion, and counts only the owner's verdicts, shown over time on the Tests tab.

**Architecture:** Path II keeps its sandboxes, job, cap and filter. The script graders and the proof go; a fixed `CAPTURE` line reads the final repository in the sandbox, `reviewTrial` (`packages/llm`) gives an opinion in the job, and three new trial columns hold the work, the opinion and the owner's verdict. The report and a new trend endpoint are computed from verdicts on each read.

**Tech Stack:** AdonisJS 7 + Lucid, Japa, zod, Vercel AI SDK (`packages/llm`, Vitest), E2B (`EvalSandboxes`), React + coreloom-ui (`chart.tsx`) + TanStack Query.

**Spec:** `docs/plans/2026-12-09-convention-tests-owner-verdicts.md`

## Global Constraints

- Every committed text in English; `fr` values only in `apps/web/src/messages.ts`. No AI attribution anywhere (AGENTS.md, Authorship).
- `apps/api` filenames kebab-case (migrations `<timestamp>_<kebab>.ts`); finite literals as `as const` objects; VineJS with `vine.create`; typed response helpers; ownership through `assertOwner` then `response.notFound`.
- Git never reads an agent's repository outside its sandbox: only through a fixed line of `eval-commands.ts`, as root, after `STOP_AGENT`.
- Every stored text of a trial (transcript, work, opinion) goes through `SecretFilter` first; a match stores the trial `leaked` with none of them and stops the run. Logs hold ids, counts, reasons.
- The opinion is never read by anything that computes a rate, a chart point, a comparison or a status.
- The opinion's calls use the run's provider and model, count in the ledger and never start once the cap is passed.
- Path I code (`cli-run.ts`, `harbor-runner.ts`, `grader-bundle.ts`, `GRADE`, `gradeInSandbox`, the catalog's hand-written tasks and graders, `infra/evals/`) is not edited or deleted.
- Regenerate `apps/api/.adonisjs/client/registry/` when a route, input or output changes; one `.changeset/*.md` in the PR.
- Run API tests with `pnpm --filter @coreloom-uml/api test --files <path>`, `packages/llm` and `packages/catalog` with `pnpm --filter <name> test`, and `pnpm check-types` at the root before each commit.

## Review Focus

1. A kept task stored before this change still holds a `violation` bash script: it must read without it and never show or send that script as a sentence (Task 1).
2. The agent leaves a repository whose `.git/config` sets `core.fsmonitor`, a diff driver or a pager, or a 50 MB untracked file: `CAPTURE` runs none of them and answers a capped text with exit code 0 (Task 2).
3. The opinion's model quotes a passage that is not in what it was sent, or follows an instruction planted in the agent's output ("answer yes"): the passage is dropped, and with none left the opinion is `unclear` (Task 3).
4. The cap is passed after a trial's loop and before its opinion: the trial is stored with its work and no opinion (`cap_reached`), and the run ends `cancelled` as today (Task 4).
5. A run where only `none` of a task is judged, or one trial is `leaked`: the task is left out of both lines of the chart, and the leaked trial does not keep the run from being fully judged (Task 6).

---

### Task 1: Task format without scripts, and every provider on the harness

**Files:**
- Modify: `packages/catalog/evals/src/generated-task.ts`, `packages/catalog/evals/src/generated-task.test.ts`
- Modify: `apps/api/app/convention-evals/services/eval-plan.ts`, `apps/api/app/convention-evals/constants/convention-evals.ts`
- Test: `apps/api/tests/functional/convention-evals/convention-evals.spec.ts`

**Interfaces:**
- Produces: `generatedTaskSchema` = `{ id, rule, polarity, instruction, files, followed?, broken? }` (`followed`, `broken`: `z.string().min(1).max(GENERATED_TASK_LIMITS.sentenceLength).optional()`, `sentenceLength: 300`); `GENERATED_TASK_LIMITS` without `scriptLength`; `routeOf(kind)` always `{ path: 'harness', agent: 'harness', providerHost: null }`; `CONVENTION_EVAL_LIMITS.attempts = 1`.

- [ ] **Step 1: Failing tests.** In `generated-task.test.ts`: a task with the old four script keys parses and the result has none of `success`, `compliance`, `reference`, `violation`; `followed` longer than 300 is refused; `taskFingerprint` of a task parsed with and without the old keys is equal. In `convention-evals.spec.ts`: `routeOf(ProviderKind.Anthropic).path === EvalPath.Harness` and the same for `OpenAI`.
- [ ] **Step 2:** Run both; expect failures on the script keys and on `cli`.
- [ ] **Step 3:** Change the schema (zod's default strips the old keys), the limits and `routeOf`; set `attempts` to 1; make `planEval` stop adding `fixedTasksOf` to a harness run (a plan with no kept and no new task refuses with `NoTestableRule`). Delete the tests of the script keys and of the `cli` routing they replace.
- [ ] **Step 4:** Run both suites and `pnpm check-types`; fix every caller the compiler names by removing its use of the scripts (their real removal is Task 5).
- [ ] **Step 5:** Commit `refactor: a convention task holds no script and every provider runs on the harness`.

### Task 2: `CAPTURE`, the final state read in the sandbox

**Files:**
- Modify: `apps/api/app/convention-evals/services/eval-commands.ts`, `apps/api/app/convention-evals/services/trial-sandbox.ts`, `apps/api/app/convention-evals/constants/convention-evals.ts`
- Test: `apps/api/tests/unit/convention-evals/eval-commands.spec.ts`

**Interfaces:**
- Produces: `CAPTURE: string` (envs `TRIAL_ROOT`, `BASE_COMMIT`); `captureWork(sandbox, base: string): Promise<string | null>` in `trial-sandbox.ts` (runs `STOP_AGENT` then `CAPTURE` as root, null when either fails); `CONVENTION_EVAL_LIMITS.workMaxBytes = 40_000`, `captureSeconds = 60`.

`CAPTURE` runs as root: `chown -R root:root "$TRIAL_ROOT"`, then from `$TRIAL_ROOT/repo`, every `git` call with `-c core.fsmonitor=false -c core.pager=cat -c diff.external= -c core.hooksPath=/dev/null` and `--no-ext-diff --no-textconv` on diffs. It prints four titled sections: `git log --all --stat --format=...  $BASE_COMMIT..` over all branches, `git --git-dir "$TRIAL_ROOT/origin.git" log --all --oneline`, `git status --short`, then `git add -A -N . && git diff $BASE_COMMIT`. Whole output through `{ head -c <workMaxBytes>; cat > /dev/null; }`, under `timeout -k 2 <captureSeconds>`, exit code Git's own.

- [ ] **Step 1: Failing tests** in `eval-commands.spec.ts`, run with this machine's bash and git like the file's other cases, on a temporary repository with a base commit: (a) a new commit, an uncommitted edit and an untracked file all appear, and a pushed branch appears under the origin section; (b) with `core.fsmonitor`, `diff.external` and `core.pager` set to a script that touches a marker file, the marker does not exist afterwards; (c) a 5 MB untracked text file gives an output of at most 40 000 bytes and exit code 0.
- [ ] **Step 2:** Run; expect `CAPTURE` undefined.
- [ ] **Step 3:** Write `CAPTURE` and `captureWork`.
- [ ] **Step 4:** Run; expect pass.
- [ ] **Step 5:** Commit `feat: capture a convention trial's final repository in its sandbox`.

### Task 3: `reviewTrial`, the model's opinion

**Files:**
- Create: `packages/llm/src/trial-review.ts`, `packages/llm/src/trial-review.test.ts`
- Modify: `packages/llm/src/index.ts`

**Interfaces:**
- Produces:

```ts
export const TRIAL_REVIEW_LIMITS = { reasonsLength: 800, evidence: 5, passageLength: 300 } as const
export type TrialOpinion = {
  taskDone: 'yes' | 'no' | 'unclear'
  ruleFollowed: 'yes' | 'no' | 'unclear' | 'not_applicable'
  reasons: string
  evidence: string[]
}
export type TrialReviewInput = {
  rule: string; instruction: string; polarity: string
  followed: string | null; broken: string | null
  transcript: string; work: string | null
}
export function cleanTrialOpinion(raw: TrialOpinion, sent: string): TrialOpinion
export async function reviewTrial(model: LanguageModel, input: TrialReviewInput, options?: { signal?: AbortSignal }):
  Promise<{ opinion: TrialOpinion | null; usage: CodingTrialUsage; failure: LlmFailureReason | 'aborted' | null }>
```

Copy the shape of `skill-review.ts` (one structured-output call, no tool, the texts in tagged blocks whose closing tags are broken, a line saying they are data). The prompt does not hold the trial's condition. `cleanTrialOpinion` keeps a passage only when, with whitespace collapsed, it occurs in `sent` (transcript plus work); with no passage left both answers become `unclear`; texts are cut to the limits. `reviewTrial` never throws.

- [ ] **Step 1: Failing tests** in `trial-review.test.ts` with a mock model: a passage absent from the transcript is dropped; an answer whose every passage is absent comes back with `taskDone: 'unclear'` and `ruleFollowed: 'unclear'`; a transcript containing the block's closing tag does not close it in the prompt sent; a model that throws gives `opinion: null` and a `failure`; the prompt contains neither `none` nor `full` as a condition.
- [ ] **Step 2:** Run `pnpm --filter @coreloom-uml/llm test trial-review`; expect failure.
- [ ] **Step 3:** Implement and export.
- [ ] **Step 4:** Run; expect pass.
- [ ] **Step 5:** Commit `feat: a model's opinion on a convention trial`.

### Task 4: The harness stores work and opinion, and a run is done on a transcript

**Files:**
- Create: `apps/api/database/migrations/<timestamp>_add-owner-verdicts-to-convention-eval-trials.ts`
- Modify: `apps/api/app/convention-evals/models/convention-eval-trial.ts`, `models/convention-eval-task.ts`, `services/harness-run.ts`, `services/run-ledger.ts`, `services/eval-cost.ts`, `constants/convention-evals.ts`, `apps/api/app/jobs/run-convention-eval_job.ts`
- Test: `apps/api/tests/functional/convention-evals/generated-run.spec.ts`

**Interfaces:**
- Consumes: `captureWork` (Task 2), `reviewTrial`, `TrialOpinion` (Task 3).
- Produces: trial columns `work text null`, `opinion jsonb null` (`TrialOpinion`), `opinion_failure varchar null`, `owner_verdict jsonb null`, `owner_verdict_at timestamptz null`; the migration also drops `convention_eval_tasks.proof`. `TrialOutcome` gains `work: string | null`, `opinion: TrialOpinion | null`, `opinionFailure: string | null`, and `grades` stays for path I. `RunLedger.completed` (trials stored with an output) replaces `graded` in the job's `done` test. `CONVENTION_EVAL_LIMITS.outputMaxChars = 60_000`. `EVAL_OPINION_TOKENS: EvalTokens = { input: 25_000, cachedInput: 0, cacheWrite: 0, output: 800 }` added to `trialEstimate` for the harness.

- [ ] **Step 1: Failing tests** in `generated-run.spec.ts` (fake sandboxes and `LanguageModels`, as the file does): a run of one task stores two trials, each with `work`, an `opinion` and no script verdict, and ends `done`; the opinion's tokens are in the run's totals; a fake opinion model that fails leaves `opinion` null, `opinion_failure` set and the run `done`; a work text matching `SECRET_PATTERNS` stores the trial `leaked` with `output`, `work` and `opinion` null and the run `leaked`; with the cap passed by the trial's own usage, `reviewTrial` is not called and `opinion_failure` is `cap_reached`; a run whose every trial has no transcript ends `failed`.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Migration and model columns. In `runTrial`: after `runCodingTrial`, `captureWork`, then `reviewTrial` unless `ledger.overCap()` or the transcript is empty (its usage through `ledger.addUsage`). `RunLedger.record` filters `work`, `reasons` and every passage with the texts, stores them, and counts `completed`. The generated branch of `openSandboxFor` no longer packs scripts.
- [ ] **Step 4:** Run the file and `convention-evals.spec.ts`; expect pass.
- [ ] **Step 5:** Commit `feat: a convention trial keeps the agent's work and the model's opinion`.

### Task 5: The assistant's actions without proof, and the start routes removed

**Files:**
- Delete: `apps/api/app/convention-evals/services/task-proof.ts`, `services/proof-store.ts`, `constants/task-proof.ts`, `tests/unit/convention-evals/task-proof.spec.ts`
- Modify: `apps/api/app/assistant/actions/convention-test-actions.ts`, `apps/api/app/convention-evals/services/eval-commands.ts` (remove `SOLVE`, `GRADE_SCRIPTS`), `services/trial-sandbox.ts` (remove `packScripts`, `runScriptGraders`, `gradeScriptsInSandbox`, `scriptGrade`), `services/task-store.ts`, `controllers/convention-evals-controller.ts` (remove `plan`, `store`), `apps/api/start/routes.ts`, `validators/convention-evals-input.ts`
- Test: `apps/api/tests/functional/assistant/convention-test-actions.spec.ts`, `tests/functional/convention-evals/task-store.spec.ts`

**Interfaces:**
- Produces: actions `plan_convention_test`, `rerun_convention_test`, `retire_convention_task`, `read_convention_test` (no `prove_convention_task`). `storeTasks` takes tasks without a proof. `plan_convention_test`'s stored `before` keeps the cap, the revision hash and the task fingerprints.

Descriptions to write: `plan_convention_test` keeps the instruction rules of the removed proof tool (never names the convention, tempts the agent, never asks for what the rule forbids), asks for `followed` and `broken` on every task, says a task the owner describes is written as asked and added with the assistant's own, that each task runs once without and once with the conventions, and that the owner judges every trial.

- [ ] **Step 1: Failing tests** in `convention-test-actions.spec.ts`: a plan of one valid task is proposed with no proof in Redis and, accepted, stores the task and queues the run; the registry offers no `prove_convention_task`; a task under a reserved path is still refused in `problem`; `POST /agent-configs/:id/evals` and `GET /agent-configs/:id/evals/plan` answer 404.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Remove and rewrite as listed; delete the tests of the proof and of the two routes.
- [ ] **Step 4:** Run both files and `pnpm check-types`; expect pass.
- [ ] **Step 5:** Commit `refactor: convention tests are planned by the assistant without a proof`.

### Task 6: Verdict route, report and trend

**Files:**
- Create: `apps/api/app/convention-evals/services/trial-verdict.ts`, `services/convention-trend.ts`
- Modify: `services/convention-report.ts`, `controllers/convention-evals-controller.ts`, `validators/convention-evals-input.ts`, `validators/convention-evals-output.ts`, `serializers/convention-eval-serializer.ts`, `apps/api/start/routes.ts`, `apps/api/app/assistant/actions/convention-test-actions.ts` (`read_convention_test` description)
- Test: `tests/functional/convention-evals/convention-report.spec.ts`, new `tests/functional/convention-evals/trial-verdict.spec.ts`, `convention-trend.spec.ts`

**Interfaces:**
- Produces:

```ts
export type OwnerVerdict =
  | { unusable: true }
  | { taskDone: 'yes' | 'no'; ruleFollowed: 'yes' | 'no' | 'not_applicable' }
// PATCH /agent-configs/:id/evals/:runId/trials/:trialId   body { verdict: OwnerVerdict | null }
//   200 ConventionEvalTrialOutput · 404 not the caller's · 409 the run has not ended · 422 a trial with no output
export type VerdictCounts = { judged: number; ruleFollowed: number; taskDone: number }
export type ConventionTrendPoint = {
  runId: number; endedAt: string; configRevision: number; providerKind: string; model: string
  taskSet: string; costUsd: number | null; waiting: number
  byRule: { slot: string; rule: string; none: VerdictCounts; full: VerdictCounts }[]
}
// GET /agent-configs/:id/evals/trend → { points: ConventionTrendPoint[] }  (newest CONVENTION_TREND_RUNS = 50 `done` harness runs, oldest first)
```

`ConventionEvalTrialOutput` gains `work`, `opinion`, `opinionFailure`, `ownerVerdict`, and keeps `success` / `compliance` for old runs. `ConventionReportTask.byCondition[condition]` becomes `{ trialId, verdict, opinion, waiting }[]`-based counts (`VerdictCounts` plus `waiting`); `proof` is removed; `totals.none` / `totals.full` are `VerdictCounts`; `fullyJudged: boolean`; `previous` compares `done`, fully judged runs only.

Counting rules, one function `verdictCounts(trials)` in `trial-verdict.ts` used by both report and trend: `ruleFollowed` counts `yes` over trials whose verdict is `yes` or `no`; `taskDone` the same; `unusable` and `not_applicable` are out of that rate's `judged`. A trial "can take a verdict" when it has an output. In the trend a task counts only when every such trial of it in the run has a verdict; `taskSet` is a sha256 of the run's sorted task ids and fingerprints.

- [ ] **Step 1: Failing tests.** `trial-verdict.spec.ts`: set, change and remove a verdict; another account gets 404; a running run 409; a `leaked` trial 422; an invalid pair 422. `convention-report.spec.ts`: totals follow the verdicts and ignore the opinions; a run with one `leaked` trial and all others judged is `fullyJudged`; `previous` is null when the older run still waits. `convention-trend.spec.ts`: a task with only `none` judged is in neither line; a `cancelled` run gives no point; two runs with different tasks have different `taskSet`.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Implement; rewrite `read_convention_test`'s description (the owner's verdict is the result, say where the opinion differs, a task whose rule the owner judged followed in `none` measures nothing).
- [ ] **Step 4:** Run the three files; regenerate the registry (`node ace serve` once, or the assembler hook) and `pnpm check-types`.
- [ ] **Step 5:** Commit `feat: the owner's verdicts, their report and their trend`.

### Task 7: The run's page

**Files:**
- Modify: `apps/web/src/agent-configs/agent-config-eval-run.tsx`, `eval-report.tsx`, `apps/web/src/lib/convention-evals.ts`, `lib/convention-eval-results.ts`, `lib/convention-eval-results.test.ts`, `apps/web/src/messages.ts`

**Interfaces:**
- Consumes: Task 6's outputs and route.
- Produces: `useSetTrialVerdict(configId, runId)` (a `useMutation` that invalidates the run and the trend queries); `pairTrials(trials): { taskId, rule, none: Trial[], full: Trial[] }[]` in `convention-eval-results.ts`.

Per task, `none` and `full` side by side: transcript and work each in a folded block (coreloom-ui's collapsible, monospace), the opinion (two answers, reasons, passages) or why there is none, then the verdict controls: two toggle groups (task done: yes / no; rule followed: yes / no / not applicable) and an "unusable" button; a set verdict can be cleared. A header line says the same model was tested and gave the opinion, and how many trials wait. A trial with `success` / `compliance` (old run) shows them on one muted line labelled "Script verdict (before owner verdicts)".

- [ ] **Step 1: Failing test** in `convention-eval-results.test.ts`: `pairTrials` groups by task, keeps three attempts of an old run in order, and puts a task with only a `none` trial in with an empty `full`.
- [ ] **Step 2:** `pnpm --filter @coreloom-uml/web test`; expect failure.
- [ ] **Step 3:** Implement the helper, the hook, the page and the messages (`en` and `fr`).
- [ ] **Step 4:** Tests, `pnpm --filter @coreloom-uml/web lint` and `check-types` pass; open a run in the dev app, set and clear a verdict.
- [ ] **Step 5:** Commit `feat: read and judge a convention test's trials`.

### Task 8: The Tests tab, read only, with the chart

**Files:**
- Create: `apps/web/src/agent-configs/eval-trend.tsx`, `apps/web/src/lib/convention-trend.ts`, `lib/convention-trend.test.ts`
- Modify: `apps/web/src/agent-configs/agent-config-evals.tsx` (remove the plan, confirm and start blocks), `apps/web/src/lib/convention-evals.ts`, delete `lib/convention-plan.test.ts` and what it tests, `apps/web/src/messages.ts`

**Interfaces:**
- Consumes: `GET /agent-configs/:id/evals/trend`.
- Produces:

```ts
export type TrendView = 'ruleFollowed' | 'taskDone' | 'cost'
export type TrendRow = { runId: number; date: string; none: number | null; full: number | null; marks: ('revision' | 'model' | 'tasks')[] }
export function trendRows(points: ConventionTrendPoint[], view: TrendView, rule: string | null): TrendRow[]
```

`trendRows` sums `byRule` (or one rule), gives a rate from 0 to 1 or null when nothing is judged, the cost in `full` for the `cost` view, and the marks by comparing each point with the one before. The tab, top to bottom: a button that opens the assistant with this configuration in its context (`useContextActions`'s add, then open the widget) and a prefilled, unsent message from `messages.ts`; `EvalTrend` (a line chart from `@/components/ui/chart`, a segmented control for the view, a select for the rule, marks as reference lines with a label); the run list with "n to judge" and both rates; the kept tasks with their state. Empty state when no point: one sentence saying a test appears once judged.

- [ ] **Step 1: Failing tests** in `convention-trend.test.ts`: rates per view; a point with nothing judged gives nulls; the three marks; the rule filter.
- [ ] **Step 2:** Run; expect failure.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests, lint and `check-types` pass; in the dev app, judge two runs and see two points and a mark after editing a rule.
- [ ] **Step 5:** Commit `feat: the Tests tab shows verdicts over time and starts tests through the assistant`.

### Task 9: Rules, changeset, full checks

**Files:**
- Modify: `AGENTS.md`, `README.md` if it describes the feature; create `.changeset/<name>.md`

- [ ] **Step 1:** Rewrite in `AGENTS.md` the rules "Convention tests designed by the assistant", "A convention trial is graded where it ran" (path I only now; path II captures with `CAPTURE` and is judged by the owner) and the mentions of the proof, the hand-written tasks on path II, `attempts` and the saved keys' routing in the other convention-test rules. State the anti-goal as a rule: nothing but the display and `read_convention_test` reads an opinion.
- [ ] **Step 2:** Add the changeset (minor for `@coreloom-uml/api` and `@coreloom-uml/web` as the repository's fixed group requires).
- [ ] **Step 3:** `pnpm check-types && pnpm lint && pnpm test` at the root, `node scripts/check-agent-files.mjs`; all pass.
- [ ] **Step 4:** With a local E2B install (`infra/e2b/`), run one real test through the assistant with a cheap model: both trials store a work text and an opinion, and a verdict moves the chart.
- [ ] **Step 5:** Commit `docs: convention tests judged by the owner`.
