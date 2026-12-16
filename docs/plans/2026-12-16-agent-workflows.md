# Agent workflows: draw how coding agents work, generate what makes them do it — design (2026-12-16)

Status: approved by the owner on 2026-12-16, templates included.
First plan: `2026-12-16-agent-workflows-steps.md` (changes 1 to 5).

## Goal

The owner draws, for a configuration of agent conventions, the way their coding agents work: where
the ticket comes from, the steps in order, which agent does which step, what has to hold before
the next one. The drawing is made in coreloom-ui's `NodeEditor`. Generating the files turns it
into a skill the agents follow, and into hooks for what a tool can enforce by itself.

**Why** (the owner's words, summarized): the method must be configurable, and the graph gives a
visual idea of the workflow the agents follow ("this agent acts at this step"). The owner also
asked how agents can be *made* to follow it, not only told.

**Exit criterion.** The owner starts from the "Feature" template, gives the plan
step to the Architect role, the code step to the Developer role and the review step to the
Reviewer role, adds a `pnpm test` gate that goes back to the code step, generates, and runs
`pull`. In Claude Code, "work on ticket 42" follows the steps with those agents. During the plan
step, a file edit is refused. The test gate only opens after the CLI itself ran `pnpm test` and
it passed.

### Not goals

- Coreloom UML does not run agents, nor start one step after another.
- No live view of a run and no approval given in Coreloom UML. That is the next project
  ("approach B"); this one must not need a new graph format to get there.
- No parallel steps: one step is current at a time.
- No assistant action that draws or edits a workflow.

### What would make it a failure

- A screen that promises more than the hooks do: each status says exactly what is refused.
- A graph that renders to prose an agent cannot follow.
- Hooks that get in the way of a session that follows no workflow, unless the owner asked for it.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A. Generate files (picked by the owner)** | The graph becomes a skill, uses the configuration's roles, and adds hooks; `pull` installs them | Reuses everything that exists and works without Coreloom UML running; the main agent moves from step to step by itself |
| B. A, and a live run | The agent reports each step through MCP, the owner approves in Coreloom UML | Real human approval; state to store, needs the network |
| C. Coreloom UML runs the workflow | It starts each agent in turn | The order is guaranteed; another product (runs, keys, repositories) |

For the interface, an ordered list was proposed first; the owner chose the `NodeEditor`, because
several agents and the ways back are hard to read in a list.

## The workflow

A configuration holds at most 10 workflows, one per kind of work: a feature, a bug fix, an upgrade. Each has a `name`, a `slug`, a `description` ("when to
use it", which the tools read to pick the skill) and a graph.

### Node kinds

| Kind | Settings | Outputs |
|---|---|---|
| `start` (exactly one) | `trigger` (one line); `tool`, the slug of an attached tool the ticket is read with, optional; `required` (off): no file edit while no workflow is running | `next` |
| `step` | `instruction` (Markdown); `role` and `tools`, slugs of the configuration, optional | `next` |
| `gate` | `check`, one of the three below; `maxRounds` (default 3, 1 to 10) | `pass`, `fail` |
| `end` (one or more) | `outcome` (one line: what is handed back) | none |

A gate's `check`:

- `command`: one command, accepted only when `splitCommands` keeps it whole.
- `file`: a path from the repository root, `*` allowed in its last segment. It passes when a
  matching file was created or changed since the workflow started.
- `approval`: the agent stops and asks the person in the session.

### Rules of the graph

One pure function, `workflowProblems(workflow)`, in the catalog. `apps/web` does not import the
catalog, so the API answers the problems with each save and each read, and the editor shows them
as of the last save. Each has a stable `code`, which the web translates, and the node it is about.

- Exactly one `start`, at least one `end`, every node reachable from `start`, and an `end`
  reachable from every node.
- Each output is connected exactly once; an input takes any number of connections.
- A loop goes through at least one gate. Without one, nothing ever stops it.
- Limits: 30 nodes, 60 connections, 20 notes, 10 groups, 2,000 characters an instruction.

A graph that breaks a rule can be saved as a **draft**: the owner must be able to leave halfway.
A draft is never rendered, and the screen says so with its problems. The shape (schema, limits) is
always checked; only the rules of the graph may wait.

A role or tool the configuration no longer has is not an error. It is left out of the
render, as `Role.tools` already does, and the editor marks the node.

Notes and groups are stored because the `NodeEditor` offers them. They are never rendered.

## Templates

A workflow starts from a template or from an empty graph. Starting from one **copies** it: a later
change to the template never touches a workflow already made.

### The owner's own

Belong to the account, so that every configuration can use them (at most 50). One is made by
"Save as a template" on a workflow, by duplicating a ready-made one, or empty. It is edited in the
same editor, renamed, duplicated and deleted on a page of its own, "Workflow templates", reached
from the agent conventions. A template keeps the whole roles its steps name, so that it also works
in a configuration that does not have them.

### Ready-made

In the catalog, read-only (duplicate one to change it). Two are ours, six follow the best-known
methods, read at their source on 2026-12-16, and one is a common practice:

| Template | Steps | Source (stars, licence) |
|---|---|---|
| Feature | Prepare, Plan, Code, Review, Pull request | ours |
| Bug fix | Prepare, Reproduce, Fix, Pull request | ours |
| Test first | Failing test, Make it pass, Refactor | common practice |
| BMad Method | Clarify, Plan (requirements, UX and architecture, stories), Build and verify, Learn and adjust | [docs.bmad-method.org](https://docs.bmad-method.org/start/how-bmad-works/) (57k, MIT, trademark) |
| Spec Kit | Constitution, Specify, Clarify, Plan, Tasks, Analyze, Implement, Converge | [github/spec-kit](https://github.com/github/spec-kit) (156k, MIT) |
| OpenSpec | Explore, Propose, Apply, Archive | [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec) (77k, MIT) |
| Superpowers | Brainstorm, Plan, Worktree, Test-driven build, Review, Finish | [obra/superpowers](https://github.com/obra/superpowers) (339k, MIT) |
| GSD Core | Discuss, Plan, Execute, Verify, Ship | [open-gsd/gsd-core](https://github.com/open-gsd/gsd-core) (12k, MIT; 64k on the archived repository it continues) |
| Compound Engineering | Brainstorm, Plan, Work, Compound | [EveryInc/compound-engineering-plugin](https://github.com/EveryInc/compound-engineering-plugin) (26k, MIT) |

They **follow the steps** of a method; they are not the method's own product, which brings its
skills, commands and files. So:

- the instructions are written by us, never copied from a project;
- the screen says "Inspired by", with a link to the source, and no logo. BMad Code's trademark
  notice allows "inspired by BMad" and forbids suggesting an endorsement;
- each has the date it was read (`verifiedOn`), like the target templates.

Left out: Kiro's specs (requirements, design, tasks: Spec Kit covers the same steps) and Ralph,
whose point is a fresh session at each turn, started from outside, which a skill cannot do.

Each step of a ready-made template can name a ready-made role of the catalog. "Add its agents too",
ticked by default when `agent-roles` is on, adds the ones missing; a role with the same slug is
used as it is, never replaced. Without it, the steps have no agent.

## What is rendered

### The skill

`<SKILL_FOLDERS[target]>/workflow-<slug>/SKILL.md`, once per distinct folder among the
configuration's targets (Codex, Cursor, Gemini CLI and the generic target share `.agents/skills`).
The `workflow-` prefix keeps it away from an installed skill's folder. It holds:

1. The frontmatter: `name` and `description`.
2. How to follow it: one step at a time, in order; announce the step; AGENTS.md's rules always
   hold; when a step's agent cannot write files, write for it the document it hands back; when a gate has failed `maxRounds` times, stop and ask the person.
3. The steps, numbered in breadth-first order from `start`, `pass` before `fail`. A step names its
   agent ("Run this step with the `developer` agent"; a tool with no agent of that kind is told to
   read the role's file) and its tools, then "Next: step 4". A gate says what is
   checked and where both outputs lead ("If it fails, go back to step 3, at most 3 times").

AGENTS.md gets one line per workflow in the `Workflow` section: when to use it and the skill's
name. With several, it first says to pick the one that fits the work and to say which, to work
without one when none fits, and to ask the person when several could. Nothing else goes there, so a session that does not use a workflow does not pay for it.

Every text the owner typed goes through `inlineMarkdown` or `blockMarkdown`. The render stays pure,
and a configuration without a workflow renders the bytes it renders today.

### Held by a hook, or only asked

| Status | When it is shown |
|---|---|
| **Held by a hook** | A hook of the tool refuses something at this node; the status names what |
| **Asked** | Only the skill's text says it |

It never says "enforced". The role matrix keeps that word for what a tool refuses whatever the
agent does, and a role that has `Bash` has nothing enforced there (`targets/claude-code.ts`),
since a command can change a file. The hooks below are a guardrail on top, not that guarantee.

`workflowStatuses(workflow, targets, roles)`, pure and in the catalog, gives the status of each node
per target. The API answers it next to the problems, drafts included.

### How it is held: `coreloom-uml flow`

A hook keeps no memory, so something must know which step is current. That is the CLI, on the
machine, with no network and no API key. It reads `workflow.json`, rendered next to `SKILL.md`.

- `flow start <slug>` records the workflow, the current node, the rounds and the state of the
  files a `file` gate watches.
- `flow next` moves on. At a `command` gate **the CLI runs the command itself**, without a shell,
  and takes `pass` or `fail` from its exit code: an agent cannot just say that the tests passed.
  At a `file` gate it looks at the files. At an `approval` gate it takes `--approved` (`pass`) or
  `--rejected` (`fail`).
- `flow next --again` gives a gate that used its rounds `maxRounds` more and takes `fail`;
  `flow next --force` takes `pass`. The skill says that only the person decides on either.
- `flow status` says where the run is. `flow stop` drops it.
- `flow guard <event>` and `flow holds-edits` are for the hooks.

**Rounds.** Each `command` or `file` gate counts its failures in a row; `pass` sets the count back
to 0. At `maxRounds`, `flow next` stays on the gate and says to ask the person. An `approval` gate
has no count, since the person is there each time.

**State.** It lives under Git's own folder (`git rev-parse --git-path coreloom-flow.json`): one run
per worktree, never committed. A run does not move to another worktree: the skill, and the first
step of the ready-made templates that use one, say to create the branch or the worktree first and to start the workflow
there. `guard` looks for the run in the worktree of the file being edited, else in the event's
`cwd`, so a session started in the main clone is held by the right run.

**The hooks**, rendered only when the configuration has a workflow that is not a draft:

- **Before a file edit** (`PreToolUse` on the edit tools): refused while the current step's role
  has no `write` right, while the current node is a gate, or, with `required`, while no workflow is
  running there. The refusal says which step is current and what opens the next one.
- **Before `git commit`, `git push` or `gh pr create`** (`PreToolUse` on `Bash`): refused while the
  current step's role has no `commit` or no `push` right (`push` for the last two), or at a gate. This is what
  keeps a pull request behind the gates: only the last step's agent has the right to push.
- **At the end of a turn** (`Stop`): when a run is on a step or on a `command` or `file` gate, the
  agent is told once to go on or to say why it stops. Never twice in a row (`stop_hook_active`), so
  that it can still ask a question; never at an `approval` gate or at a gate out of rounds.

A file that a `file` gate of the workflow watches can always be written: an architect that cannot
write code still has a plan to save. A step without a role holds nothing back. Outside a run, and without `required`, the hooks allow
everything.

**The `Stop` hook that exists** runs the checks at each stop, and would push an agent to fix code
during a read-only step. With a workflow, its command becomes `coreloom-uml flow holds-edits ||
(the command of today)`: skipped while edits are refused, unchanged otherwise, and still run when
the CLI is missing.

**Claude Code first.** Its hooks page was read again on 2026-12-16: a hook of the committed
`.claude/settings.json` can refuse a tool call and continue a turn. Codex, GitHub Copilot and
Gemini CLI document equivalents; each gets its hooks in a later change, after its pages are read
for its template (`verifiedOn`, `sources`) and a case is added to the catalog's `test:e2e`. Until
then they show "Asked". Cursor's page redirected to another site that day and was not read: it
stays "Asked".

**What it does not stop**, which the screen and the generated recommendation must say:

- a file changed, or a push made, through a command the hook does not recognize;
- an agent that edits the state, or runs `flow next --approved`, `--force` or `flow stop` by itself;
- a machine without the CLI: the hook's command fails, and Claude Code lets the call through;
- an agent that never starts the workflow, unless `required` is on.

An `approval` gate therefore also says that the approval itself is only asked for. What must hold
before a merge belongs in the CI workflow the configuration can already render, on a protected
branch.

## Where it goes in the code

- **`packages/catalog/src/workflows/`**: the types, `workflowSchema`, `WORKFLOW_LIMITS`,
  `workflowProblems`, `workflowStatuses`, and the ready-made templates with `en`/`fr` labels. `src/render/workflow.ts` renders. `AgentContextInput` and `AgentContextOutput` gain
  `workflows`. `CATALOG_VERSION` is raised.
- **File kind**: both files are sent as `AgentFileKind.Role`, a file managed whole: a new kind would
  make the published CLI look for markers, and a manifest that names one is "malformed" to it. But
  `planPull` tests `isJson` before `isWhole`, so `workflow.json` would be merged like settings: the
  CLI tests `isWhole` first from change 6 on, in the update and in the removal. Since the file
  holds commands the CLI runs, `pull` asks before creating or changing it, as for settings.
- **`apps/api/app/agent-configs/`**: table `agent_config_workflows` (`agent_config_id` with
  `ON DELETE CASCADE`, `slug` unique in its configuration, `name`, `description`, `graph` in
  `jsonb`), `services/agent-workflows.ts` as its only writer, modelled on `agent-roles.ts`, and
  `POST`, `PATCH`, `DELETE` under `/agent-configs/:id/workflows`. Every write locks the
  configuration and bumps its `revision`, but a change of positions, notes or groups alone does
  not: it changes no file. A generation stores the workflows in its inputs.
- **Own templates**: table `workflow_templates` (`user_id` with `ON DELETE CASCADE`, `name`,
  `description`, `graph` and `roles` in `jsonb`), written by `services/workflow-templates.ts` only.
- **Flag**: `agent-workflows`, off by default, 404 while off. Roles need `agent-roles` and tools
  need `agent-tools`: without them the pickers are hidden.
- **Merge, export and import** carry workflows, with the same slug conflict as roles. They are
  left out while the flag is off, and counted in `skipped`.
- **`apps/web`**: a "Workflows" section in the configuration's page (`AGENT_CONFIG_SECTIONS`): the
  list, "Start from a template", and the editor at full width. `src/agent-configs/workflow-kinds.ts`
  holds the four kinds and converts between the stored graph and the `NodeEditor`'s value. It drops
  `pinned` and `disabled`, which mean nothing here. Saving is explicit, with a warning before
  leaving unsaved changes. A card shows the step's agent in its summary line.
- **coreloom-ui**: the `NodeEditor` is made for automations that run. It needs a way to hide the
  Input and Output tabs, the pinned data and Disable, which would be noise here. That is changed in
  coreloom-ui, then installed, never patched in `apps/web`. It also needs an `issues` prop: today it
  shows only the problems it finds itself (`validateWorkflow`), not the API's. The statuses need
  nothing new: they go in the card's summary line and in a `custom` field of the panel.

## In what order

1. **coreloom-ui**: the option that hides the data tabs and Disable, and the `issues` prop.
2. **Catalog**: schema, rules of the graph, templates, the skill and the line of AGENTS.md. Every
   gate is "Asked".
3. **API**: table, routes, flag, generations, merge, export and import.
4. **Web**: the section and the editor. The feature can be used from here on.
5. **Templates**: the owner's own, and their page.
6. **CLI**: `flow` and whole `.json` files, with their tests, then published.
7. **Claude Code hooks**: `workflow.json`, the hooks, the "Held by a hook" status. It comes after 6,
   since a hook must not call a command the published CLI does not have.
8. **Codex, GitHub Copilot and Gemini CLI**: one change each.

Each pull request of this repository carries its changeset, and its text for AGENTS.md.

## How it is checked

- Catalog: unit tests of each rule of the graph; a snapshot of two templates for every target; a
  configuration without a workflow keeps its bytes.
- API: functional specs as for the roles (flag off, another account's configuration, draft, slug
  taken, revision, merge, round trip of an export).
- CLI: `flow` against a temporary repository with a fake `CommandRunner`: a failing command never
  opens a gate, rounds run out then `--again`, two worktrees do not share a state, `guard` allows everything
  outside a run.
- `test:e2e` of the catalog: the rendered settings refuse an edit during a read-only step in the
  real Claude Code, as it already loads the other settings.
- By hand, once: the exit criterion, in a real repository.

## Calls made without the owner, to correct if wrong

- At most 10 workflows a configuration, 3 rounds by default.
- A step whose role cannot write is what forbids editing: there is no second setting for it.
- `required` is off by default, since it also refuses a quick edit the owner asks for outside any
  ticket until `flow start` is run.
- A step does not name skills yet: the renderer knows neither the held skills nor the names they
  install under. The instruction can name one; a picker comes later if it is missed.
- `git push` is held by the role's rights, not by a setting of its own.
- The owner's templates are private to the account, and not part of the export file yet.
- An explicit save, not an autosave, as the other parts of a configuration do.
- A draft can be saved, but is never generated.
