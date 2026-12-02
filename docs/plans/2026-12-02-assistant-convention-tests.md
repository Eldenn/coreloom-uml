# Convention tests designed by the assistant

## Intent

The owner wants to know how effective their coding agent is on the tasks it is given, depending
on its configuration: what the agent conventions (AGENTS.md, settings, hooks) change in the work
an agent does. Today a convention test runs three hand-written tasks (`packages/catalog/evals/tasks/`:
`conventional` and `imperative` commit messages, `pnpm`), so almost every configuration has
nothing to test. The assistant should instead design the tasks for the rules a configuration
holds, show the owner what it will test, run the tests in its sandboxes and report in full.

## Goals

- The workspace assistant designs exercise tasks for the rules of one agent configuration: a
  small repository built for the task, a user's instruction that says nothing of the convention,
  and two graders (`success`: the work is done; `compliance`: the rule is followed).
- Before the owner sees anything, the assistant proves each grader in an exercise sandbox: on a
  correct solution and on a violating one it writes itself, `success` passes on both, `compliance`
  passes on the first and fails on the second. A task whose proof fails is fixed by the assistant
  in the same loop or dropped.
- The owner sees a plan card (tasks, their instruction, the rule each grades, what each grader
  checks, trials, estimated cost against the cap) and accepts or refuses it. Nothing runs before.
- Accepting queues a convention test of these tasks: `none` against `full`, several attempts each,
  on the existing path II harness, with the owner's provider.
- The tasks are kept, so the owner can run them again after changing the configuration and
  compare the reports.
- A full report: per task and condition, success and compliance rates with the graders' reasons,
  tokens, cost, duration, commands run; the difference `full` minus `none`; which tasks were
  dropped and why; and that the graders were written by the model and proven on two solutions,
  not reviewed by a person.

## Non-goals

- Tasks on the owner's real repository (the owner chose exercise repositories: comparable across
  runs and aimed at one rule each).
- Path I (the real Claude Code or Codex CLI with a saved key). It stays refused until #153; the
  report says it measures "your model + your configuration through our harness". When #153 lifts
  it, assistant tasks follow the same path as the fixed ones.
- Changing the three fixed tasks or how they are graded.
- Editing a stored task by hand in the UI (the owner asks the assistant to redesign it).

## Anti-goals

- A report that says "100 % compliance" because a grader checks nothing. Every grader is proven
  before it counts, and the report never presents a model-written grader as reviewed.
- Any secret, key or account data in an exercise or trial sandbox.
- A test that spends money the owner did not see on the card.

## Constraints (from AGENTS.md and the code)

- A request fits in `RESEARCH_REQUEST_BUDGET_MS` (Cloudflare closes at 100 s): designing happens
  in the assistant's loop with continuations (`unfinished`, `CONTINUATIONS_MAX`); the test itself
  is a job (`RunConventionEvalJob`, queue `convention-evals`), queued by the accepted action's
  `afterCommit`.
- Write actions never run during the loop: the plan is a `write` action stored `pending`, applied
  only on accept, through the same service as `POST /agent-configs/:id/evals` (`startConventionEval`).
- Graders run where the trial ran, never on a server of ours (`GRADE`, as root, after `STOP_AGENT`).
  This holds for the proof too: it runs in a sandbox, never in the API or the worker.
- Exercise and trial sandboxes come from `EvalSandboxes` (template `EVAL_TEMPLATE_NAME`), cut off
  every network (`isolate`, confirmed), `DENY_SUDO` first, no environment or file of ours but the
  workspace and the graders. Only fixed command lines; what varies is an environment variable.
- Every text of a trial goes through `SecretFilter` before it is stored or logged; a leak stores
  the trial `leaked` and stops the run.
- The cap (`evalCapUsd`), the account lock (`eval-lock.ts`), the hard limit and the sweep stay as
  they are.
- Behind `convention-evals` and `assistant-actions` (and `diagram-assistant`); `available(user)`
  also needs `EvalSandboxes.configured()`. Not offered to `openai-codex` (no verified two-step tool
  calls).
- A model call uses the caller's provider (kind and model of the request; the job gets ids only).

## Approaches

- **A. Proof during the conversation (chosen by the owner).** A read tool of the assistant builds
  the exercise repository in an exercise sandbox and runs the graders on the assistant's two
  solutions; the assistant sees a failing grader and fixes it in the same loop. The card shows
  proven tasks only. Cost: a sandbox inside the chat loop under the 100 s budget, carried over
  continuations like repository reads.
- B. Design in a job, then a card posted to the conversation. No time limit, but no job writes
  into a conversation today, and the owner waits twice.
- C. No proof before the card: the run job proves each grader before the first trial and drops a
  failing task. Simplest, but nobody fixes a failing grader and the card shows tasks that may
  vanish.

A was chosen because the graders' reliability is what makes the report worth reading, and only A
lets the assistant fix its own grader before the owner pays for trials.

## Design

### Task format (data, not code)

An assistant task is stored as data, validated by a zod schema in `packages/catalog/evals`
(`generatedTaskSchema`), the same shape as `EvalTask` where it can be:

- `id` (kebab-case, unique within the configuration), `rule`: either `{ kind: 'ready', slot, rule }`
  (a ready-made rule the configuration holds) or `{ kind: 'own', ruleId }` (one of the owner's own
  rules, `agent_config_rules.id`, decided by the owner: they are most of what a configuration says),
  `polarity`, `instruction`.
- `files`: the exercise repository (path → text), committed once as its base commit.
- `success` and `compliance`: each one shell script (bash). It runs as root in the trial's sandbox
  from the repository root, with `BASE_COMMIT` and `ORIGIN` as environment variables, and answers
  by exit code: 0 pass, 1 fail, 2 not applicable (compliance only); anything else, or past the
  grading timeout, is a grading failure. Its first lines of output (capped) are the reason.
- `reference` and `violation`: each one shell script, the model's own solution, run as the
  model's user (`user`) on a fresh workspace to prove the graders.
- Bounds as `as const` constants: files per task, bytes per file and per task, script length,
  tasks per configuration, tasks per plan.

The format is the same for every kind of rule; whether a rule can be graded mechanically is the
assistant's to judge, and a rule it cannot grade gets no task (the plan says so).

### Proof tool (read action, during the loop)

`prove_convention_task` (`convention-test-actions.ts`, `available` with `convention-evals` and
E2B): input is one task. It opens one exercise sandbox and builds the workspace **in the sandbox**
(builder's call: the API image has no git, and no git may run on our servers over files the model
wrote): the task's files go up as a tarball packed with `tar` (no git), and a new fixed line
(`SETUP_FILES`) commits them as the base commit and makes the bare `origin`, as `createWorkspace`
does. Task paths are checked first (relative, normalized, no `.git/`, no path a convention file
takes). The run job builds a generated task's workspace the same way, so proof and trials see the
same repository. Then, for each of `reference` and
`violation`, on its own fresh copy of the workspace: runs the solution as `user` through a fixed
line (`SOLVE`, the script as an environment variable), `STOP_AGENT`, then both graders as root
through a fixed line (`GRADE_SCRIPT`). It answers the four verdicts with their capped reasons and
whether the proof holds. It also runs `compliance` on the untouched workspace and answers it
(`untouched`, as `EvalTask` has). The sandbox is killed in a `finally`. Its activity shows the
task id and the verdicts, never a script's output beyond the capped reasons. Nothing is stored in
the database: a passing proof is recorded as the task's fingerprint (sha256 of its canonical JSON)
with its verdicts in one Redis key of the conversation that expires by itself
(`CONVENTION_PROOF_TTL_MS`), so the plan action can check that every task it carries was proven
as it is.

One sandbox per call keeps the call under the budget; the model proves tasks one call each and
goes on over continuations.

### Plan action (write action)

`plan_convention_test`: input is the configuration id and the tasks (new or kept ones by id),
plus attempts. `problem` refuses tasks that fail the schema. `subject` checks the configuration is
the caller's. The input also carries the provider's kind and model: the ones of the message that proposed it
(builder's call: the accept request carries no provider), shown on the card, used for the estimate
and by the run. `currentProblem` runs `planEval`'s checks (credential, provider, cap,
`cli_path_unavailable`) when proposed and accepted. The proof is checked **at proposal only**
(builder's call): a new hook of write actions, `proposalProblem(input, user, context)`, run by the
proposing code with the `ActionContext` (so it has the conversation id), refuses a new task whose
fingerprint has no passing proof in the conversation's key (the model is told to prove it first),
and its verdicts are stored with the action for the card; accepting reads those stored verdicts,
so a card left for a while does not fail when the key expires. A kept task (by id) carries its
stored proof. The plan also lists the fixed tasks (`EVAL_TASKS`) whose rule the configuration
holds (builder's call): they run beside the assistant's as the reviewed reference, marked as such. `before` is a fingerprint of the tasks and the configuration's
revision, so a configuration changed since makes the card stale (409 `changed`). The card lists every task: instruction, rule, files (expandable), both graders'
scripts, the proof's verdicts, trials, estimate and cap.

`apply` stores the tasks (`convention_eval_tasks`, see below), creates the run and queues the job
in `afterCommit`, through `startConventionEval` extended to take task ids.

### Storage

- `convention_eval_tasks`: `user_id`, `agent_config_id` (cascade), `slug` (the task id), `rule_slot` and `rule_id` (a ready-made rule) or `agent_config_rule_id` (an own rule, nullable FK),
  the task as `jsonb` (checked by `generatedTaskSchema` on every read), `proof` (`jsonb`:
  the verdicts at the last proof), `rule_text_hash` (for an own rule: the hash of its text when
  proven), `created_at`, `retired_at`. Unique `(agent_config_id, slug)` among active rows.
- Which tasks stay active (builder's call): a plan adds its new tasks; a new task with the slug of an
  active one retires the old one (its row stays, so old runs still name it). An own rule whose text
  changed since (`rule_text_hash`) makes its task "to review": not run again until the assistant
  proves a new version; a deleted own rule retires its tasks (`ON DELETE SET NULL` on the rule link
  plus `retired_at`). A task whose rule the configuration no longer holds is skipped when rerun
  and the report says so. The assistant retires a task on the owner's request with a write action
  `retire_convention_task`.
- A run may mix fixed and assistant tasks, so no `source` column on the run: a pivot `convention_eval_run_tasks`
  (run, task) records which assistant tasks it ran (none for a run started from the existing route). `convention_eval_trials.task_id` keeps the
  slug; a new nullable `generated_task_id` links the row.
- Running the same tasks again: a second action `rerun_convention_test` (configuration, optional
  task ids, default all active) and a button on the report page (`POST /agent-configs/:id/evals`
  with `taskIds`), both through `startConventionEval`.

### Running

`RunConventionEvalJob` loads the run's tasks (fixed ones from `EVAL_TASKS`, assistant ones from
the table) into one `HarnessTrial` list. A generated task is graded through a second fixed line
(`GRADE_SCRIPTS`) that unpacks the scripts and runs them like the proof does; the grader archive
holds the run's scripts as files, never on a command line. Everything else (cap, filter, lock,
deadline, sweep) is unchanged. Path I is not touched.

### Report

The run page (`agent-config-eval-run.tsx`) gains, for an assistant run: per task the rule,
instruction, proof, and per condition the success and compliance rates over attempts with each
grader's reason; `full − none` per rule; dropped or failed tasks with their reason; totals; and a
banner that the graders were written by the model and proven on two solutions. When a run with the
same tasks exists for an older revision, the page shows the change from it.

The written analysis is the assistant's: a read action `read_convention_test` answers a run's
results (bounded, filtered texts only, never a transcript beyond the stored capped output) and the
owner asks the assistant in the conversation once the run is done; the card links to the run page.
No job writes into a conversation.

### Prompts

The assistant's instructions describe the task format, the proof, and the rules: an instruction
never names the convention; one rule per task; prove before proposing; drop what cannot be graded
mechanically and say so. The configuration's rules come through `read_agent_config`.

## Left to the builder

- Exact bounds and their constants; the exit codes' names.
- Whether `GRADE_SCRIPTS` shares `GRADE`'s grader archive layout.
- The web card component layout (coreloom-ui components only) and message strings (`en`, `fr`).
- Migrations and the registry regeneration.
