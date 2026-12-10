# Convention tests judged by the owner

Replaces the grading half of `2026-12-02-assistant-convention-tests.md`. Its sandbox, cost and
secret rules stay.

## Intent

The owner wants to test agent conventions entirely through the assistant and to be the judge of
the result. Today a script written by the model decides whether a trial followed the rule, and
the owner sees rates. The owner does not want a deterministic verdict: they want to read what
the tested agent did, decide themselves, and have the assistant's opinion beside each trial to
help. They also want to see, on one screen, how the agent does over time.

## Goals

- Everything that starts a test goes through the assistant: it proposes the list of tasks (it
  writes them when the configuration has none), the owner adds tasks of their own by describing
  them to the assistant, accepts the plan card, and the test runs.
- Each task runs once without the conventions (`none`) and once with them (`full`).
- For each trial the owner can read what the tested agent did: its commands with their output,
  and the final state of the repository (commits, diff).
- When a trial ends, the owner's model reads that work and gives an opinion: was the task done,
  was the rule followed, why, with the passages that show it. It is produced by the run's job,
  so it is there when the owner opens the run.
- The owner gives the verdict of each trial. Only the owner's verdicts count in a report or a
  chart.
- The Tests tab of an agent configuration shows the agent's results over time as a chart, from
  the owner's verdicts, with and without the conventions.

## Non-goals

- Path I (a coding agent's CLI with a saved key). No owner can reach it any more (see "Every
  provider runs on path II"); its code, its hand-written tasks and its graders stay, unused,
  behind `CONVENTION_EVALS_CLI_PATH`. Converting or removing it is a separate decision.
- Writing or editing a task in a form. The owner describes a task; the assistant writes it.
- More than one attempt per condition. The owner runs the test again for more.
- A conversation message written by a job when a run ends. The opinions are on the run's page;
  the owner asks the assistant to read the run (`read_convention_test`) for a summary.
- Tasks on the owner's real repository.

## Anti-goals

- The assistant's opinion counted as a verdict anywhere: in a rate, a chart point, a comparison
  or a "passed" label. Nothing but the display and `read_convention_test` reads it.
- A chart that reads as a measurement of progress when the model, the conventions or the tasks
  changed between two points without saying so.
- Any loosening of the trial sandbox: no network, no secret, fixed command lines, every stored
  text through `SecretFilter`.
- Spending the owner did not see on the card: the opinion calls are in the estimate and under
  the cap.

## Constraints

- A model call uses the caller's provider: the opinion is made with the run's provider and
  model, resolved in the job's `process()` like the trial's own calls. So the tested model and
  the model that gives the opinion are the same; the run's page says so.
- What the tested agent wrote is a stranger's text for the opinion's model. The opinion call has
  no tool, its prompt marks the work as data and breaks the closing tags it contains.
- Git never reads the agent's repository outside its sandbox. The final state is captured in the
  trial's sandbox, as root, after `STOP_AGENT` and the `chown` to root, by one fixed command
  line with a capped output.
- The cap, the account lock, the hard limit, the sweep and the leak rule (`leaked` stores no
  output and stops the run) stay as they are.
- A write action of the assistant never runs during its loop; the plan stays a `pending` action
  applied on accept through `startConventionEval`.

## Approaches

1. **Transform path II in place (chosen by the owner).** Keep the harness, the sandboxes, the
   job, the cap, the filter, the kept tasks and the plan card. Remove the scripts, the proof and
   the hand-written tasks from path II. Add the capture, the opinion, the owner's verdict and the
   chart.
2. Keep the scripts as a third signal beside the opinion and the verdict. Dropped: the owner
   does not want them, and it keeps all the proof code.
3. A new domain beside the old one. Dropped: it duplicates the harness and its safety rules.

## Design

### Every provider runs on path II (decided by the owner)

A saved `anthropic` or `openai` key no longer routes a run to path I: `routeOf` sends every kind
to the harness, which calls the model from the worker through `userLanguageModel`, so no key
enters a sandbox. The `cli_path_unavailable` refusal and the `cli_path` skip reason no longer
occur for a new run. The report says, as today, that it measured "your model + your
conventions", not Claude Code or Codex.

### A task

A task is data: its slug, the rule it is about (a ready-made rule held, or one of the owner's
own), its `polarity` as today, the files of a small repository, the instruction given to the
agent, and two short sentences for the reader: what following the rule looks like in this task,
and what breaking it looks like (`followed`, `broken`; optional so tasks kept before still
read). No title, no script, no proof.

`generatedTaskSchema` loses its four scripts (`success`, `compliance`, `reference`,
`violation`); a stored task that still holds them reads without them, and stored rows are not
rewritten. The two sentences have names of their own so that an old row's `violation` script is
never read as a sentence. `taskFingerprint` is computed on the new shape. The path rules stay (`RESERVED_PATHS`, `clashingPath` at run time), and so do the limits on
files and sizes. The instruction rules stay in the assistant's tool description: it never names
the convention, it tempts the agent to break the rule, it never asks for what the rule forbids.

Kept tasks, their states (`active`, `to_review`, `rule_gone`, `retired`) and `storeTasks` stay.
The `proof` column is dropped.

### Planning, through the assistant only

- `prove_convention_task` is removed, with `task-proof.ts`, `proof-store.ts`, `SOLVE` and the
  proof constants.
- `plan_convention_test` carries the new tasks and the kept ones to run. Its `atProposal` no
  longer asks for a proof; it still stores the proposing message's provider. Its card lists every
  task with its rule, its instruction, its two sentences and its file names, the number of
  trials (two per task) and the cost estimate against the cap. `before` keeps the cap and the
  fingerprints so a change makes the card stale.
- The owner adds a task by telling the assistant what to test; the tool descriptions say that a
  task the owner asks for is written as asked and added to the plan with the assistant's own.
- `rerun_convention_test` and `retire_convention_task` stay.
- Path II runs the kept tasks only: the hand-written tasks are no longer added to its runs.
- `POST /agent-configs/:id/evals` and `GET /agent-configs/:id/evals/plan` are removed, with the
  web's plan and confirm blocks. The run list and the run page routes stay.

### A trial

`CONVENTION_EVAL_LIMITS.attempts` becomes 1 for path II.

After the agent's loop ends: `STOP_AGENT`, then a new fixed line `CAPTURE` replaces
`GRADE_SCRIPTS`. As root, after the `chown`, from the repository root, with Git told to run no
external diff, text conversion, pager or file monitor, it prints, capped and drained like the
other lines: the commits since `BASE_COMMIT` on every branch with their messages and stats, what
`origin.git` received, the status, and the diff from `BASE_COMMIT` to the working tree
(untracked files included). The text is stored on the trial as its `work`, cut at a limit of its
own, after `SecretFilter` like the transcript.

A trial whose capture fails keeps its transcript and is marked as such; it is not an error of
the run.

### The assistant's opinion

`reviewTrial` (`packages/llm`, one call, no tool, structured output) gets the rule's text, the
instruction, the task's polarity and two sentences, the transcript as it is stored (so every
passage it quotes is one the owner can find on the page; `outputMaxChars` is raised to hold the
whole transcript) and the captured work. It is not told
which condition the trial ran in. It answers:

- `taskDone`: `yes`, `no` or `unclear`;
- `ruleFollowed`: `yes`, `no`, `unclear` or `not_applicable` (the agent never reached the point
  where the rule applies);
- `reasons`: a short text;
- `evidence`: a few passages quoted from what it was sent.

The answer is cleaned before it is stored: a quoted passage that is not in the text sent is
dropped, and an opinion left without any passage is stored as `unclear`. The stored opinion goes
through `SecretFilter` too.

The harness calls it once per trial that produced a transcript, with the run's model (under
`withClaudeLock` for `claude-code`, as the trial is). Its tokens go to the ledger like the
trial's, and the plan's estimate adds them. An opinion that fails leaves the trial without one,
with a reason; the trial and the run go on. An opinion never starts once the cap is passed.

Nothing of the work or the opinion is logged: counts only.

### When a run is done

Path II has no grade any more: a run ends `done` when at least one trial produced a transcript,
`failed` otherwise. The other end statuses keep their meaning.

### The owner's verdict

`PATCH /agent-configs/:id/evals/:runId/trials/:trialId`, session only, the configuration's
owner. A verdict is either two answers, `taskDone` (`yes` / `no`) and `ruleFollowed` (`yes` /
`no` / `not_applicable`), or `unusable` (the trial tells nothing: the agent failed for a reason
of its own, the task was broken). Sending null removes it. It can be changed at any time, on a
trial of any ended run. A trial with no stored output (`leaked`, sandbox unavailable) takes no
verdict.

### The report

`conventionReport` is rewritten around the owner's verdicts: per task and condition, the
verdict, the opinion, and whether a verdict is waiting; the totals are counts of verdicts
(`ruleFollowed` yes over judged, `taskDone` yes over judged, `unusable` and `not_applicable`
left out of the rate and counted apart), and how many trials still wait. A run is fully judged
when every trial that can take a verdict has one. The change since the last run is computed on
verdicts, between `done` runs that are fully judged.

`read_convention_test` answers that report. Its description tells the model to say where its
opinion and the owner's verdict differ, to treat the owner's verdict as the result, and to call
a task one that measures nothing when the owner judged the rule followed without the conventions.

### The run's page

Per task, its two trials side by side (`none`, `full`), each with: the commands and their output
(the stored transcript, folded), the captured work (folded), the opinion with its passages, and
the verdict controls. The page says that the same model was tested and gave the opinion, and how
many trials wait for a verdict.

A run from before this change shows what it stored: its transcript, and its script verdicts on
one muted line labelled as such. It can be judged like any other.

### The Tests tab

Read only. From top to bottom:

- a button that opens the assistant with this configuration in its context and a prefilled,
  unsent message asking to test it;
- the chart;
- the list of runs (date, tasks, trials, how many wait for a verdict, the two rates);
- the kept tasks with their state.

The chart (coreloom-ui's `chart.tsx`): one point per ended run, two lines (`full`, `none`), three
views (rule followed, task done, cost per run) and a filter by rule. Only `done` runs of path II
make a point. A task counts in a point only when all its trials of that run are judged, so both
lines cover the same tasks; a run with no such task has no point. A run from before this change
enters the chart once judged, like any other (the mark for a changed set of tasks tells it
apart). Marks on the axis
where, from one run to the next, the configuration's revision, the model or the set of tasks
changed.

It reads `GET /agent-configs/:id/evals/trend`: for the newest ended runs (bounded), the date, the
revision, the provider kind and model, a fingerprint of its task set, the cost, and per condition
and per rule the counts of verdicts. Computed on each read from the trials; nothing is stored.

## Left to the builder

- Column names and the shape of the stored verdict and opinion.
- The limits: the captured work's size, the opinion's reason and passage lengths, the number of
  passages, the number of runs in the trend.
- How the transcript is folded and shown (it is one text today).
- The opinion's token estimate in the plan.
- Which now-unused pieces of path II go (`gradeScriptsInSandbox`, `packScripts`, `SCRIPT_*`
  paths) and which stay because path I still needs them (`grader-bundle.ts`, `GRADE`, the
  catalog's hand-written tasks and graders).
- The rewrite of the three convention-test rules of `AGENTS.md`, the messages (`en`, `fr`), the
  regenerated Tuyau registry and the changeset.

## Calls made without the owner

- The opinion does not know the trial's condition.
- An opinion with no passage found in the text is stored as `unclear`.
- Old runs stay, can be judged, enter the chart once judged, and show their script verdicts as
  a legacy line.
- A task has no title; `polarity` stays; the sentences are named `followed` and `broken`.
- Only `done` runs make a chart point, and a task counts only when all its trials are judged.
- `unusable` and `not_applicable` exist as answers and are left out of the rates.
- The old columns of script verdicts stay (old runs, path I).
