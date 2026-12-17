# Agent workflows, part 1 (draw and generate): implementation plan

**Goal:** The owner draws a workflow in the `NodeEditor` on their agent conventions, and the next generation holds the skill the agents follow.

**Architecture:** The graph, its rules, its templates and its rendering are pure functions in `packages/catalog`. The API stores workflows like roles (`agent_config_workflows`), answers their problems and freezes the finished ones in a generation. `apps/web` converts the stored graph to and from the `NodeEditor`'s value.

**Tech Stack:** zod, Vitest; AdonisJS 7, Lucid, VineJS, Japa; React 19, TanStack Query/Form, coreloom-ui `NodeEditor` (`@xyflow/react` 12.12.0).

**Spec:** `docs/plans/2026-12-16-agent-workflows.md`

**This plan covers changes 1 to 5 of the spec.** Changes 6 and 7 (the CLI's `flow`, `workflow.json`, the hooks, `workflowStatuses`, the `required` setting) get a second plan once this one is merged. Until then no screen and no file says that anything is held back: `required` is left out of the schema, to be added with a default of `false`.

## Global Constraints

- Every committed text is in English; `fr` values only in `apps/web/src/messages.ts` and in the catalog's `Localized` labels. Authorship follows AGENTS.md.
- Exact dependency versions only. This plan adds none.
- `apps/api` file names are kebab-case; migrations `<timestamp>_<kebab>.ts`; validators use `vine.create`; responses use the typed helpers.
- `apps/web` never imports `@coreloom-uml/catalog`: types come from the API client. Registry files are left as installed.
- The render is pure, and **a configuration without a workflow renders the bytes it renders today**.
- Limits: 10 workflows a configuration; 30 nodes, 60 connections, 20 notes, 10 groups a graph; 2,000 characters an instruction or a note; `maxRounds` 1 to 10, 3 by default.
- Ready-made templates: instructions in our own words, never copied from a project; "Inspired by" and a link, no logo, nothing that suggests an endorsement.
- Flag `agent-workflows`, off by default: every workflow route answers 404 while it is off.
- `apps/api/.adonisjs/client/registry/` is regenerated and committed with the routes.
- One pull request per part (A to E), each with a `.changeset/*.md`; B to E each from their own worktree and branch.

## Review Focus

1. An owner leaves a workflow half drawn and generates: it is saved, shown with its problems, and absent from every generated file (Tasks 3, 6).
2. An instruction holding Markdown headings, raw HTML, a code fence or `coreloom-uml:`: it stays inside its step and cannot open a managed block (Task 3).
3. A role is renamed or deleted after a step named it: the workflow still renders, without that agent, and the node is marked (Tasks 3, 5, 9).
4. Two failing gates that lead into each other, or a loop of steps only: reported, never an endless render (Task 2).
5. The owner leaves the editor, or drags a node, with unsaved changes: they are warned, and a drag alone never makes the files stale (Tasks 5, 9, 12).

---

## Part A: coreloom-ui

### Task 1: `NodeEditor` for graphs the app does not run

In the `coreloom-ui` repository, in its own worktree, following its `AGENTS.md`.

**Files:**
- Modify: `src/components/ui/node-editor.tsx`, `stories/components/node-editor.stories.tsx` (story `NotRun`), `stories/guidelines/NodeEditor.md`, `api/node-editor.api.md` (through `pnpm api:report`)
- Test: `tests/node-editor.spec.ts`
- Create: `.changeset/node-editor-not-run.md`

**Interfaces:**
- Produces, on `NodeEditorProps`:
  - `runnable?: boolean` (default `true`). `false` removes the Input and Output tabs (the settings show without tabs), the sample data, Test node, and every way to disable a node (panel button, menu, `D`).
  - `issues?: { nodeId: string; message: string }[]`: the app's own problems, shown after the editor's on the card, in the panel and in the toolbar's count, whatever `showIssues` is. One whose `nodeId` is not in the graph is ignored.

- [ ] **Step 1: Write the failing tests** on the `NotRun` story (a start, a step and an end, `runnable={false}`, `issues={[{ nodeId: 'step', message: 'The role reviewer no longer exists.' }]}`):
  - `a graph that is not run has no data tabs`: with `step` selected, the panel has no `tab` role, and its `instruction` field is visible;
  - `nothing disables a node of a graph that is not run`: no "Disable" button in the panel or its context menu, and pressing `d` on the card leaves its name unchanged;
  - `the app's issues show on the card and in the panel`: the panel holds the message and the toolbar counts 1.
- [ ] **Step 2: Run them.** `pnpm storybook:build && pnpm test tests/node-editor.spec.ts`. Expected: the three fail, the others pass.
- [ ] **Step 3: Implement both props**, with their JSDoc and a paragraph each in the guide.
- [ ] **Step 4: Run** `pnpm api:report && pnpm starter:sync && pnpm format && pnpm lint && pnpm typecheck && pnpm test:unit && pnpm docs:check && pnpm registry:build && pnpm registry:size --check`, then Step 2's command. Expected: all pass.
- [ ] **Step 5: Commit** `feat: NodeEditor for graphs the app does not run, with the app's own issues`.

Part D needs this merged and its registry published. Parts B and C do not.

---

## Part B: catalog

### Task 2: The workflow, its rules and its templates

**Files:**
- Create: `packages/catalog/src/workflows/workflow.ts`, `problems.ts`, `templates.ts`, each with its `.test.ts`
- Modify: `packages/catalog/src/index.ts` (export all of it)

**Interfaces:**
- Produces, in `workflow.ts`:

```ts
export const WORKFLOW_LIMITS = {
  perConfig: 10, nodes: 30, edges: 60, notes: 20, groups: 10,
  instruction: 2_000, line: 300, name: 100, description: 600, slug: 55,
  rounds: 10, defaultRounds: 3, coordinate: 100_000,
} as const
export const WorkflowNodeKind = { Start: 'start', Step: 'step', Gate: 'gate', End: 'end' } as const
export const WorkflowOutput = { Next: 'next', Pass: 'pass', Fail: 'fail' } as const
export const GateCheckKind = { Command: 'command', File: 'file', Approval: 'approval' } as const
export type GateCheck =
  | { kind: 'command'; command: string }
  | { kind: 'file'; path: string }
  | { kind: 'approval'; question: string }
type Base = { id: string; name: string; position: { x: number; y: number } }
export type WorkflowNode =
  | (Base & { kind: 'start'; trigger: string; tool: string | null })
  | (Base & { kind: 'step'; instruction: string; role: string | null; tools: string[] })
  | (Base & { kind: 'gate'; check: GateCheck; maxRounds: number })
  | (Base & { kind: 'end'; outcome: string })
export type WorkflowEdge = { id: string; source: string; output: WorkflowOutput; target: string }
export type WorkflowBox = { id: string; position: { x: number; y: number }; width: number; height: number; text: string; color: string | null }
export type WorkflowGraph = { nodes: WorkflowNode[]; edges: WorkflowEdge[]; notes: WorkflowBox[]; groups: WorkflowBox[] }
export type Workflow = { slug: string; name: string; description: string; graph: WorkflowGraph }
export const workflowSchema: z.ZodType<Workflow>
export function outputsOf(kind: WorkflowNodeKind): readonly WorkflowOutput[]
/** The order steps are numbered in: breadth first from the start, `pass` before `fail`. */
export function workflowOrder(graph: WorkflowGraph): WorkflowNode[]
/** Whether both write the same files: positions, notes and groups aside. */
export function sameWorkflowContent(a: Workflow, b: Workflow): boolean
```

- Produces, in `problems.ts`: `WORKFLOW_PROBLEM_CODES`, `type WorkflowProblem = { code: WorkflowProblemCode; nodeId: string | null; message: string }`, `workflowProblems(workflow: Workflow): WorkflowProblem[]` (ordered by node order in the graph, whole-graph problems first) and `missingReferences(workflow: Workflow, held: { roles: readonly string[]; tools: readonly string[] }): { nodeId: string; kind: 'role' | 'tool'; slug: string }[]`.
- Produces, in `templates.ts`: `type WorkflowTemplate = { slug: string; label: Localized; hint: Localized; source: { name: string; url: string; verifiedOn: string } | null; workflow: Workflow }`, `WORKFLOW_TEMPLATES: readonly WorkflowTemplate[]`, `templateWorkflow(template: WorkflowTemplate, checks: readonly string[]): { workflow: Workflow; roles: Role[] }`. A step's `role` is the slug of a `ROLE_PRESETS` entry; `roles` are those presets through `presetRole`, each once.

The schema is strict and checks the **shape only**: types, limits, unique ids, edges whose ends exist and whose `output` is one of its source's. Empty texts are accepted, since a draft may hold them. Texts refuse no character (the render makes them safe), but one-line texts refuse a line break.

The codes: `start_count`, `no_end`, `unreachable`, `no_way_out` (no `end` reachable), `output_unconnected`, `output_twice`, `input_of_start`, `loop_without_gate`, `loop_without_step` (a loop of gates only), `empty_text` (a step's instruction, a gate's question, an end's outcome, the start's trigger), `invalid_command` (`splitCommands(command)` is not exactly `[command.trim()]`), `invalid_path` (absolute, `..`, a backslash, or `*` outside the last segment).

- [ ] **Step 1: Write the failing tests.**
  - `workflow.test.ts`: the schema refuses 31 nodes, a second node with one id, an edge to a missing node, a `pass` edge leaving a step, an unknown key and an instruction of 2,001 characters; accepts an empty instruction. `workflowOrder` gives `start, plan, approve, code, test, end` for a graph whose `fail` edge is listed before `pass`. `sameWorkflowContent` is `true` after a move, a new note and a new group, `false` after a changed instruction.
  - `problems.test.ts`: one case per code, each asserting `code` and `nodeId`; `a loop of two steps is reported and ends` ; `a loop through a gate is not a problem`; `pnpm test && rm -rf /` and `pnpm test | cat` are `invalid_command`, `pnpm test` is not; `docs/plans/*.md` is valid, `docs/*/a.md`, `/etc/x` and `../x` are not.
  - `templates.test.ts`: every template passes `workflowSchema`; with `checks` `['pnpm lint', 'pnpm test']` it has no problem, and every command gate runs `pnpm test` (the last check); with `[]` its only problems are `invalid_command`; every role is in `ROLE_PRESETS`; every template with a `source` has an `https` URL; slugs and descriptions are unique.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/catalog exec vitest run --dir src workflows`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement.** `loop_without_gate`: drop the gates, then look for a cycle among the nodes left. The templates are the table below.
- [ ] **Step 4: Run** Step 2's command, then `pnpm turbo lint check-types --filter=@coreloom-uml/catalog`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(catalog): agent workflows, their rules and ready-made templates`.

**The templates.** `→` is the next node. `[role]` is a preset. `?` is an approval gate and `$` a command gate, each followed by where `fail` goes. Positions come from one helper (a column a step, left to right), not typed by hand. Each step's instruction is the sentence given, in English.

| Slug, label (en / fr) | Description | Graph |
|---|---|---|
| `feature`, Feature / Nouvelle fonctionnalité | Use for a new feature or a change in behaviour. | Prepare → Plan `[software-architect]` → ?Is this plan right? (Plan) → Code `[senior-developer]` → $Tests (Code) → Review `[code-reviewer]` → ?Is the change ready for a pull request? (Code) → Open the pull request → end |
| `bug-fix`, Bug fix / Correction de bug | Use when something that exists is broken. | Prepare → Reproduce `[senior-developer]` → Fix `[senior-developer]` → $Tests (Fix) → Open the pull request → end |
| `test-first`, Test first / Les tests d'abord | Use for a small change whose result can be stated as a test. | Failing test → Make it pass → $Tests (Make it pass) → Refactor → $Tests again (Refactor) → end |
| `bmad`, Inspired by the BMad Method / Inspiré de la BMad Method | Use for a product or a large feature, built one story at a time with specialist agents. | Clarify `[product-manager]` → Requirements `[product-manager]` → UX and architecture `[software-architect]` → Stories `[product-sprint-prioritizer]` → ?Are these the right stories? (Stories) → Build the story `[senior-developer]` → $Tests (Build the story) → Review `[code-reviewer]` → ?Is this story done? (Build the story) → Retrospective `[project-manager-senior]` → end |
| `spec-kit`, Inspired by Spec Kit / Inspiré de Spec Kit | Use for a feature that needs a written specification first. | Principles → Specify `[product-manager]` → Clarify `[product-manager]` → ?Does the specification say what you want? (Specify) → Plan `[software-architect]` → Tasks → Analyze `[code-reviewer]` → Implement `[senior-developer]` → $Tests (Implement) → Converge `[code-reviewer]` → ?Does the code match the specification? (Implement) → end |
| `openspec`, Inspired by OpenSpec / Inspiré d'OpenSpec | Use to change code that already exists, with a short proposal first. | Explore → Propose → ?Do you agree with this proposal? (Propose) → Apply `[senior-developer]` → $Tests (Apply) → Archive → end |
| `superpowers`, Inspired by Superpowers / Inspiré de Superpowers | Use when the idea is still vague and has to be discussed before it is built. | Brainstorm → ?Is this the design you want? (Brainstorm) → Write the plan → ?Is this plan right? (Write the plan) → Set up a worktree → Build test first `[senior-developer]` → $Tests (Build test first) → Review `[code-reviewer]` → ?Is the review settled? (Build test first) → Finish the branch → end |
| `gsd`, Inspired by GSD Core / Inspiré de GSD Core | Use for long work cut into phases, one phase at a time. | Discuss → Plan `[software-architect]` → Execute `[senior-developer]` → $Tests (Execute) → Verify `[testing-reality-checker]` → ?Does it do what you asked? (Plan) → Ship → end |
| `compound`, Inspired by Compound Engineering / Inspiré de Compound Engineering | Use when what is learned on the way should serve the next change. | Brainstorm → Plan `[software-architect]` → ?Is this plan right? (Plan) → Work `[senior-developer]` → $Tests (Work) → Review `[code-reviewer]` → ?Is the review settled? (Work) → Open the pull request → Write down what was learned → end |

Instructions shared by name: *Prepare*, *Set up a worktree*: "Create the branch, or the worktree, this work happens in, and do every later step from there." *Plan*, *Write the plan*: "Read the request and the code it touches. Write in `docs/plans/` what will change, where, in which order, and how it will be checked. Change no other file." *Code*, *Execute*, *Work*, *Implement*, *Apply*: "Carry out what was agreed, and nothing more. Add or change the tests that prove it." *Review*: "Read the whole change against what was agreed. List what is wrong or missing, each with its file and line. Fix nothing." *Open the pull request*, *Ship*, *Finish the branch*: "Push the branch, open a pull request linked to the ticket, and say in the ticket what was done." *Failing test*: "Write one test that states the expected result, run it, and see it fail for the right reason." *Make it pass*: "Write the least code that makes the test pass." *Refactor*: "Clean up what was just written, without changing what it does." *Build test first*: "Take the plan's tasks one by one: write a failing test, then the least code that makes it pass, then commit."

Own instructions: *Reproduce*: "Find the smallest way to make the bug happen, and write a test that fails because of it." *Fix*: "Fix the cause, not the symptom, until that test passes." *Clarify* (`bmad`): "Find out what should be true at the end, what must not change, and what is out of scope. Say so if the idea is not worth building." *Requirements*: "Write the requirements in `docs/specs/`, each one checkable." *UX and architecture*: "Decide how people will use it and how it is built, and write each decision with its reason next to the requirements." *Stories*: "Cut the work into stories that each deliver something, in order, each with its acceptance criteria." *Build the story*: "Build the first story that is not done, and only that one, with its tests." *Retrospective*: "Write what went well, what did not, and what changes in the stories left." *Principles*: "Read the project's principles in AGENTS.md. Where one this work needs is missing, ask the person." *Specify*: "Write in `docs/specs/` what is needed and why. Leave the technology out." *Clarify* (`spec-kit`): "List what the specification leaves open, ask the person, and write the answers into it." *Tasks*: "Cut the plan into small tasks, in order, each one checkable." *Analyze*: "Compare the specification, the plan and the tasks. List every gap and contradiction, and settle them before any code." *Converge*: "Compare the code with the specification. List what is missing or different." *Explore*: "Read the code the change touches, weigh the options, and say which one you would take." *Propose*: "Write in `docs/changes/` why the change is needed, what it changes, how, and the list of tasks." *Archive*: "Bring the project's specifications up to date with what was built, and move the proposal to `docs/changes/archive/`." *Brainstorm*: "Ask the person questions, one at a time, until you can say what they want and why. Then write the design in `docs/specs/`." *Discuss*: "Pick the next phase and settle with the person the decisions it depends on." *Verify*: "Use what was built as its user would. Report what does not work, with the steps to see it." *Write down what was learned*: "Write in `docs/solutions/` the problem, what solved it and what to do next time, so that the next plan can use it."

Starts and ends, in order of the table: "A ticket asks for a feature or a change in behaviour." / "A pull request linked to its ticket."; "A ticket or a person reports a bug." / "A pull request with the fix and its test."; "A small change is asked for." / "The change and its test."; "A product or a large feature is asked for." / "One story done, and the stories left in order."; "A feature is asked for." / "Code that matches its specification."; "A change to existing code is asked for." / "The change built and its specifications up to date."; "Someone has an idea to build." / "A branch ready to merge."; "A project has a phase left to build." / "A pull request for the phase."; "A change is asked for." / "A pull request, and what was learned written down."

`source` takes the name and the URL of the spec's table, `verifiedOn` `2026-12-16`; it is `null` for the first three.

### Task 3: Rendering the skill

**Files:**
- Create: `packages/catalog/src/render/workflow.ts`, `packages/catalog/src/render/workflow.test.ts`
- Modify: `packages/catalog/src/render/render-agent-context.ts`, `src/targets.ts` (comment of `AgentFileKind.Role`: "a file managed whole: a role's or a workflow's"), `src/version.ts` and `package.json` (`0.28.0`)

**Interfaces:**
- Consumes: Task 2's `Workflow`, `workflowSchema`, `workflowProblems`, `workflowOrder`; `SKILL_FOLDERS`.
- Produces: `AgentContextInput.workflows?: readonly Workflow[]`; `workflowSkillName(slug: string): string` (`workflow-<slug>`); `renderWorkflow(workflow: Workflow, context: { roles: readonly { slug: string; name: string; files: readonly string[] }[]; tools: readonly AgentTool[] }): string`, the whole `SKILL.md` without a final line break.

One file per distinct `SKILL_FOLDERS[target]` of the targets: `<folder>/workflow-<slug>/SKILL.md`, `kind: AgentFileKind.Role`. A workflow that fails `workflowSchema`, has a problem, or repeats an earlier slug is left out. `roles[].files` are that role's files for the targets that share the folder, so each copy names files its readers have.

The text, for a graph of one step, one gate and an end:

```markdown
---
name: "workflow-feature"
description: "Use for a new feature or a change in behaviour."
---

# Feature

Follow the steps below in order, one at a time, and say which step you are starting. The rules of AGENTS.md hold at every step. Do not skip a step or a check: when you cannot do one, stop and ask the person. When a step's agent cannot write files, save for it the document it hands back.

Starts when: A ticket asks for a feature or a change in behaviour. Read it with **Linear** (MCP server `linear`).

## 1. Code

Agent: **Developer**. Run this step with the `developer` agent when your tool can start one; otherwise read `.claude/agents/developer.md` first and act as it says.

Carry out the plan.

Next: step 2.

## 2. Check: Tests

Run `pnpm test`.

- It passes: go to the end.
- It fails: go back to step 1, at most 3 times. After that, stop and ask the person.

## End: Pull request

Hand back: A pull request linked to its ticket.
```

A `file` gate reads "Check that a file matching `docs/plans/*.md` was created or changed since the workflow started.", with "It was" / "It was not". An `approval` gate reads "Stop and ask the person: Is this plan right? Wait for their answer; never answer for them.", with "They agree" / "They do not", and no count. A `fail` output that leads forward says "go to step n". Tools of a step: "Tools: **Linear** (MCP server `linear`)." Ends are named when there are several ("go to the end \"Abandoned\"").

An instruction goes through `blockMarkdown`, and a heading at the start of a line outside a fence is escaped (`\#`), so that it cannot pass for a step. Every other text goes through `inlineMarkdown`. The frontmatter is written as `claude-code.ts` writes a role's (`JSON.stringify(wellFormed(oneLine(stripMarkers(…))))`).

AGENTS.md, `Workflow` section, after the ready-made rules and before the owner's: `` **Feature**: Use for a new feature or a change in behaviour. Follow the `workflow-feature` skill, step by step. ``

With two workflows or more, those lines come after this one: "Before you start a piece of work, pick the one workflow below that fits it and say which. When none fits, work without one; when several could, ask the person."

- [ ] **Step 1: Write the failing tests.**
  - `the skill reads as the plan says`: the text above, exactly.
  - `an instruction cannot leave its step`: for `'# 9. Fake\n<b>x</b>\ncoreloom-uml:begin'`, the output has no line starting with `# 9` and no `<b>` left unescaped, and does not contain `MARKER_PREFIX`.
  - `a role or a tool the configuration does not hold is left out`: no `Agent:` line, no throw.
  - In `render-agent-context.test.ts`: `without workflows, nothing changes` (output deep-equals the one with `workflows: []` and with the key absent); `one skill per folder` (targets `codex`, `cursor`, `claude-code` give exactly `.agents/skills/workflow-feature/SKILL.md` and `.claude/skills/workflow-feature/SKILL.md`); `with two workflows, the agent is told to pick one` (the line shows with two, not with one); `a draft is never rendered` (neither file nor line); a snapshot of the `feature` and `bmad` templates for every target.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/catalog exec vitest run --dir src render`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement**, rendering the workflows after the roles in `renderAgentContext`. Raise the version in both files.
- [ ] **Step 4: Run** `pnpm turbo test lint check-types --filter=@coreloom-uml/catalog`. Expected: PASS, with no change to an existing snapshot but for the version where one holds it.
- [ ] **Step 5: Check the published CLI takes the files**: add to `apps/cli`'s pull tests (the file that covers a `role` file) a generation holding `.agents/skills/workflow-x/SKILL.md` of kind `role`: pulled whole, a second pull changes nothing, and a generation without it deletes it. Run `pnpm --filter @coreloom-uml/cli test`. Expected: PASS without a change to the CLI's source.
- [ ] **Step 6: Commit** `feat(catalog): render agent workflows as skills`, with a changeset for the packages outside the `ignore` list that change.

---

## Part C: API

### Task 4: Flag, table and model

**Files:**
- Create: `apps/api/database/migrations/1736300000000_create-agent-config-workflows-table.ts`, `app/agent-configs/models/agent-config-workflow.ts`, `app/agent-configs/services/workflows-flag.ts`
- Modify: `packages/feature-flags/src/flags.ts`, `app/agent-configs/models/agent-config.ts` (`hasMany` `workflows`), `app/agent-configs/constants/agent-config.ts` (`AGENT_WORKFLOWS_MAX = WORKFLOW_LIMITS.perConfig`)
- Test: `tests/functional/agent-configs/agent-config-workflows.spec.ts`

**Interfaces:**
- Produces: `FeatureFlagKey.AgentWorkflows = 'agent-workflows'`; `agentWorkflowsEnabled(user: User): Promise<boolean>`, `AGENT_WORKFLOWS_NOT_FOUND`; `AgentConfigWorkflow` with `id`, `agentConfigId`, `slug`, `name`, `description`, `graph: WorkflowGraph`, dates and `toWorkflow(): Workflow`.

- [ ] **Step 1: Write the failing tests** (group "storage"): stores a template's workflow and reads it back deep-equal; refuses two of one slug in one configuration; goes with its configuration.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/api test functional --files=tests/functional/agent-configs/agent-config-workflows.spec.ts`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement**, modelled on the role's migration and model. `graph` is `jsonb`; column widths come from `WORKFLOW_LIMITS`; unique on (`agent_config_id`, `slug`); raise the migration's timestamp if `main` has passed it.
- [ ] **Step 4: Run** Step 2's command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): store agent workflows behind agent-workflows`.

### Task 5: Writes and routes

**Files:**
- Create: `app/agent-configs/services/agent-workflows.ts`, `app/agent-configs/controllers/agent-config-workflows-controller.ts`, `app/agent-configs/controllers/workflow-templates-controller.ts`
- Modify: `validators/agent-configs-input.ts`, `validators/agent-configs-output.ts`, `serializers/agent-config-serializer.ts`, `services/owned-agent-config.ts`, `start/routes.ts`, `.adonisjs/client/registry/`
- Test: the spec of Task 4

**Interfaces:**
- Consumes: `checkRole`'s pattern, `findOwnedAgentConfig`, `bumpRevision`, `inputsChecks`.
- Produces:
  - `createWorkflow(configId, user, from: { template: string; withRoles: boolean } | Workflow, client?)`, `updateWorkflow(configId, workflowId, user, fields: Partial<Workflow>, client?)`, `removeWorkflow(configId, workflowId, user, client?)`, with the role services' outcomes (`notFound`, `refused`, `conflict`, or `{ config, workflow }`).
  - `AgentWorkflowOutput = Workflow & { id: number; problems: WorkflowProblem[]; missing: { nodeId: string; kind: 'role' | 'tool'; slug: string }[]; createdAt: string; updatedAt: string }`, in `AgentConfigDetailOutput.workflows`.
  - `POST /agent-configs/:id/workflows` (201), `PATCH` and `DELETE /agent-configs/:id/workflows/:workflowId`, named `agent_configs.workflows.store|update|destroy`, answering `{ workflow, impact }` (204 for a delete); `GET /workflow-templates` (`workflow_templates.index`) answering `{ templates: { slug, label, hint, source, steps: number, roles: { slug, name }[] }[] }`.

The input checks names, lengths and that `graph` is an object; the whole workflow then goes through `workflowSchema` (422 `{ error: { message: 'Invalid workflow', problems } }`). Graph problems never refuse a save: they are answered. A slug typed by the owner that is taken is a 409, like a role's; a template used twice takes `-2`, `-3`… in its slug and its name.

`withRoles` (422 while `agent-roles` is off) adds, through `createRole` in the same transaction, the template's roles whose slug the configuration does not have; past `AGENT_ROLES_MAX` nothing is created (422). Otherwise a step keeps its role only when the configuration has that slug.

- [ ] **Step 1: Write the failing tests.**
  - `404 while the flag is off` on the four routes, and for another account's configuration.
  - `creates from a template with the repository's checks`: with `tooling.checks` holding `pnpm lint && pnpm test`, 201, `problems` is `[]` and the command gate runs `pnpm test`; without it, `problems[0].code` is `invalid_command`, still 201.
  - `adds the template's agents`: `bmad` with `withRoles` adds its six roles and every step names one held; a `code-reviewer` edited by the owner stays as it was; without `withRoles`, on an empty configuration, every step's `role` is null and `missing` is `[]`.
  - `saves a draft`: a lone start is 200 with problems; an unknown node kind is 422; an eleventh workflow is 422.
  - `a moved node does not bump the revision`: a `PATCH` with other positions leaves `revision`; another instruction adds 1.
  - `marks the role a step lost`: after `DELETE` of role `reviewer`, the configuration's `workflows[0].missing` is `[{ nodeId, kind: 'role', slug: 'reviewer' }]`.
- [ ] **Step 2: Run** the spec. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.** Every write locks the configuration; `updateWorkflow` bumps only when `!sameWorkflowContent(stored, next)`. Add the `workflowId` number matcher to the route group.
- [ ] **Step 4: Regenerate the registry** (`node ace serve` once), then run the spec, `pnpm turbo lint check-types --filter=@coreloom-uml/api`. Expected: PASS, and the registry in `git status`.
- [ ] **Step 5: Commit** `feat(api): routes of agent workflows and their templates`.

### Task 6: Generations, merge, export and import

**Files:**
- Modify: `app/agent-configs/services/agent-context.ts`, `agent-config-merge.ts`, `agent-config-writes.ts`, `validators/agent-configs-input.ts` and `-output.ts` (merge choices and conflicts), `app/assistant/actions/agent-config-actions.ts` (the merge action's `choices` and its conflict sentence), `app/transfers/validators/transfers-input.ts`, `app/transfers/services/export-bundle.ts`, `import-bundle.ts`
- Test: `tests/functional/agent-configs/agent-config-workflows.spec.ts`, `tests/functional/agent-configs/agent-config-merge.spec.ts`, `tests/functional/transfers/transfers.spec.ts`

**Interfaces:**
- Produces: `AgentConfigInputs.workflows?: Workflow[]` (id order, key absent when there is none, drafts left out); `MergeSource.workflows`, `MergeChoices.workflows`, `AgentMergeConflictsOutput.workflows: { slug: string; options: { sourceId: number; name: string; description: string }[] }[]`; `agentConfigBundle.workflows` optional in the file, so an older export is still read; `skipped.workflows: number` in the import's answer.

- [ ] **Step 1: Write the failing tests.**
  - `a generation holds the workflow's skill`: the files hold `.claude/skills/workflow-feature/SKILL.md`; editing an instruction afterwards gives `impact.stale` true and that path as `modified`.
  - `a draft is not generated`: no such file, and `inputs` has no `workflows`.
  - Merge: two equal workflows become one; two different ones with one slug answer a conflict, settled by `choices.workflows`; more than 10 together is refused.
  - Transfers: a round trip keeps a workflow, its notes and positions; a file without the key imports; with the flag off, the export leaves them out and an import counts them in `skipped.workflows`.
- [ ] **Step 2: Run** the three specs. Expected: the new cases FAIL.
- [ ] **Step 3: Implement**, following what each file does for roles. On import a step's `tools` and the start's `tool` are emptied, since tools do not travel.
- [ ] **Step 4: Run** `pnpm turbo test lint check-types --filter=@coreloom-uml/api`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): agent workflows in generations, merges and transfers`, with the changeset.

---

## Part D: web

### Task 7: The editor component and its data

**Files:**
- Install: `pnpm dlx shadcn@latest add @coreloom/node-editor` from `apps/web` (`src/components/ui/node-editor*.tsx`); revert any change it makes to `package.json` pins or to other registry files that is not needed
- Create: `apps/web/src/lib/agent-workflows.ts` (hooks), `src/lib/workflow-graph.ts`, `src/lib/workflow-graph.test.ts`

**Interfaces:**
- Consumes: Task 1's `runnable` and `issues`; Task 5's routes through `client`.
- Produces:
  - `useWorkflowTemplates(enabled)`, `useCreateWorkflow(configId)`, `useUpdateWorkflow(configId)`, `useDeleteWorkflow(configId)`, on the pattern of `src/lib/agent-roles.ts`.
  - `toEditorGraph(graph: WorkflowGraph): Workflow` and `fromEditorGraph(workflow: Workflow): WorkflowGraph` (`Workflow` from `@/components/ui/node-editor`, `WorkflowGraph = AgentConfig['workflows'][number]['graph']`).
  - `sameGraph(a: WorkflowGraph, b: WorkflowGraph): boolean`, positions included: whether there is something to save.

- [ ] **Step 1: Write the failing tests** in `workflow-graph.test.ts`: a graph with the four kinds, a loop, a note and a group survives `fromEditorGraph(toEditorGraph(g))` deep-equal; `pinned` and `disabled` are dropped; a new gate with only the kind's `defaults` converts to `check: { kind: 'command', command: '' }` and `maxRounds: 3`; `maxRounds` of `''`, `0` and `99` become 3, 1 and 10; an edge without `sourcePort` gets its source's first output; positions are rounded.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/web test workflow-graph`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement** both files.
- [ ] **Step 4: Run** `pnpm turbo test lint check-types --filter=@coreloom-uml/web`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): the node editor and the workflows' data`.

### Task 8: The Workflows section

**Files:**
- Create: `apps/web/src/agent-configs/agent-config-workflows.tsx`
- Modify: `src/agent-configs/catalog.ts` (`'workflows'` after `'roles'`), `agent-config-summary.tsx`, `merge-agent-configs.tsx` (the workflow conflicts, as the roles'), `src/messages.ts`

**Interfaces:**
- Produces: `AgentConfigWorkflows({ configId, config, onOpen }: { configId: number; config: AgentConfig; onOpen: (workflowId: number) => void })`; messages under `t.workflows`.

- [ ] **Step 1: Implement** the list, on the pattern of `agent-config-roles.tsx`: each workflow's name, description, number of steps, and a "Draft" badge with its count of problems; Open and Delete (`Popconfirm`); "Start from a template" (a `Dialog` listing each template's name, when to use it, its number of steps, its agents and, for a method, "Inspired by" with a link to its source, then "Add its agents too", ticked by default and shown only with `agent-roles`) and "Draw one" (a start connected to an end), both opening the editor once created; `Empty` when there is none; the buttons disabled at 10. Section shown only with `useFeature('agent-workflows')`. The card's description says what it does today: "The steps are written as a skill your coding agents follow. Nothing forces them to yet: put what must hold before a merge in your CI." (`fr`: « Les étapes deviennent un skill que vos agents suivent. Rien ne les y oblige encore : ce qui doit tenir avant un merge se vérifie dans votre CI. »)
- [ ] **Step 2: Run** `pnpm turbo test lint check-types --filter=@coreloom-uml/web`. Expected: PASS.
- [ ] **Step 3: Commit** `feat(web): list agent workflows in the conventions`.

### Task 9: The editor

**Files:**
- Create: `apps/web/src/agent-configs/workflow-kinds.tsx`, `workflow-gate-field.tsx`, `workflow-tools-field.tsx`, `agent-config-workflow-editor.tsx`
- Modify: `agent-config-tab.tsx` (`AgentConfigView.workflow?: number`), `src/routes/_authed.projects.$projectId.tsx`, `src/routes/_authed.agent-configs.$id.tsx` (`?workflow=<id>`), `src/messages.ts`

**Interfaces:**
- Consumes: Tasks 7 and 8.
- Produces: `useWorkflowKinds(roles, tools): NodeKind[]` (memoised); `WorkflowEditor({ workflow, roles, tools, saving, onSave, onBack }: { workflow: AgentConfig['workflows'][number]; roles: { slug: string; name: string }[]; tools: { slug: string; name: string }[]; saving: boolean; onSave: (next: WorkflowFields) => Promise<void>; onBack: () => void })`, which knows no configuration, and `AgentConfigWorkflowEditor({ configId, config, workflowId, onBack })` around it.

- [ ] **Step 1: Implement the kinds.** `start` (`inputs: []`, `max: 1`, `removable: false`), `step`, `gate` (outputs `pass`, `fail`), `end` (`outputs: []`). Every text field has `expression: false`. A step's `role` is a `select` of `roles` with "No particular agent" first; its tools, and the start's tool, show only with `agent-tools`. A gate's `check` is one `custom` field (`workflow-gate-field.tsx`): a `SegmentedControl` of the three kinds, then that kind's one input. `summary`: a step's agent by name, a gate's command, path or question.
- [ ] **Step 2: Implement the editor**: the name and "When to use it" above the canvas; `NodeEditor` at full width with `runnable={false}` and `issues` made of the API's problems (translated by `code`) and `missing` ("The agent reviewer no longer exists."), as of the last save; Save in `actions`, disabled when nothing changed. A refusal shows through the message pattern of `roleErrorMessage`. After a save with problems: "Saved as a draft: it is left out of the files until its problems are fixed." An id that is not in `config.workflows` shows the list with "This workflow no longer exists."
- [ ] **Step 3: Warn before losing changes**: TanStack Router's `useBlocker` with an `AlertDialog` (`enableBeforeUnload` too), only when the name, the description or `sameGraph` says something changed. A successful save clears it.
- [ ] **Step 4: Run** `pnpm turbo test lint check-types build --filter=@coreloom-uml/web`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): draw an agent workflow in the node editor`.

---

## Part E: the owner's templates

### Task 10: Templates of the account

**Files:**
- Create: `apps/api/database/migrations/1736300000001_create-workflow-templates-table.ts`, `app/agent-configs/models/workflow-template.ts`, `app/agent-configs/services/workflow-templates.ts`
- Modify: `workflow-templates-controller.ts`, `agent-workflows.ts`, the validators, the serializer, `start/routes.ts`, the registry
- Test: `tests/functional/agent-configs/workflow-templates.spec.ts`

**Interfaces:**
- Consumes: `assertOwner`, `workflowSchema`, `roleSchema`, `workflowProblems`, Task 5's `createWorkflow`.
- Produces:
  - `WORKFLOW_TEMPLATES_MAX = 50`; `WorkflowTemplateOutput = { id, name, description, graph, roles: Role[], problems, createdAt, updatedAt }`.
  - `createTemplate(user, from: { workflowId: number } | { builtin: string } | { templateId: number } | { name: string; description: string; graph: WorkflowGraph })`, `updateTemplate(templateId, user, fields: { name?, description?, graph? })`, `removeTemplate(templateId, user)`.
  - `GET /workflow-templates` also answers `own: WorkflowTemplateOutput[]`, newest first; `POST`, `PATCH` and `DELETE /workflow-templates/:id`, session only.
  - `createWorkflow`'s `from` also takes `{ templateId: number; withRoles: boolean }`.

`roles` are the whole roles the steps name, copied from the configuration (or from the presets) when the template is made, their `tools` emptied when they list some, as an import does; the steps' and the start's tools are emptied too. An update drops the roles no step names any more. A workflow's slug is made from the template's name.

- [ ] **Step 1: Write the failing tests.** 404 while the flag is off, and for another account's template on the three writes and on `templateId`; `saves a workflow as a template with its agents`, then `uses it in another configuration` (both roles are added, the graph is equal but for the tools); `a template edited later leaves the workflow made from it alone`; `duplicates a ready-made template`; a draft can be a template; the 51st is 422; they go with the account.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/api test functional --files=tests/functional/agent-configs/workflow-templates.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then regenerate the registry.
- [ ] **Step 4: Run** `pnpm turbo test lint check-types --filter=@coreloom-uml/api`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): workflow templates of the account`.

### Task 11: The templates page

**Files:**
- Create: `apps/web/src/routes/_authed.agent-configs.templates.tsx` (`?template=<id>` opens the editor), `src/agent-configs/workflow-templates.tsx`
- Modify: `src/lib/agent-workflows.ts` (`useCreateTemplate`, `useUpdateTemplate`, `useDeleteTemplate`), `agent-config-workflows.tsx` ("Save as a template" on each workflow; the owner's templates first in the picker, then the ready-made ones, with a search), `_authed.agent-configs.index.tsx` (a "Workflow templates" button, behind the flag), `src/messages.ts`

- [ ] **Step 1: Implement.** "Mine": Edit, Duplicate, Delete, and "New template"; `Empty` when there is none. "Ready-made": a read-only preview (`NodeEditor` with `readOnly`) and "Duplicate to change it", with the source's link and the line "These follow the steps of known methods. They are not those projects' own tools, and no project endorses them." (`fr`: « Ils suivent les étapes de méthodes connues. Ce ne sont pas les outils de ces projets, qui ne les cautionnent pas. »). Editing opens Task 9's `WorkflowEditor` with the template's `roles` and no tools. The ready-made graphs for the preview come from `GET /workflow-templates` (add `graph` to its answer).
- [ ] **Step 2: Run** `pnpm turbo test lint check-types build --filter=@coreloom-uml/web`. Expected: PASS.
- [ ] **Step 3: Commit** `feat(web): manage workflow templates`.

### Task 12: Try it, then document it

**Files:**
- Modify: `AGENTS.md` (one rule after "Agent roles"), `.changeset/agent-workflows.md`

- [ ] **Step 1: Run the app** (API, worker, web) with `agent-workflows` and `agent-roles` on, and check by hand, in light and dark and at phone width:
  1. "Feature" opens with no problem once `tooling.checks` is held, and reads without dragging anything.
  2. Give Plan, Code and Review an agent each: the cards say so. Save, generate: `SKILL.md` names the three agents and the loop back to Code.
  3. Delete the Reviewer role: the Review card is marked.
  4. Remove the connection after Plan, save: "draft"; generate: no skill, no line in AGENTS.md.
  5. Move a node, then press Back: the warning shows. Save: the conventions do not become stale.
  6. From the keyboard alone: add a step, connect it from the panel, save.
  7. Add "Bug fix" next to "Feature", generate and `pull`: asked in Claude Code for a bug fix, then for a feature, the agent names the right workflow each time.
  8. "Inspired by the BMad Method" with its agents adds six roles, opens with no problem, and reads at a glance.
  9. Save that workflow as a template, change it on the templates page, use it in another configuration: its agents come along, and the first workflow has not moved.
  10. `coreloom-uml pull` in a scratch repository installs the skill, and Claude Code lists `workflow-feature`.
- [ ] **Step 2: Write the AGENTS.md rule**: where the graph, its rules and its render live (`packages/catalog/src/workflows/`, `render/workflow.ts`); shape refused, problems answered, drafts never rendered; `agent-workflows.ts` the only writer; layout changes do not bump the revision; a template is copied, never linked; ready-made ones are in our own words, "inspired by", re-read at their source (`verifiedOn`) before a change; references by slug, left out when gone; the files are of kind `role`, and why; nothing is enforced until the `flow` command exists, so no text may say so.
- [ ] **Step 3: Run** `pnpm lint && pnpm check-types && pnpm test && node scripts/check-agent-files.mjs` at the root. Expected: PASS.
- [ ] **Step 4: Commit** `docs: AGENTS.md says how agent workflows are stored and rendered`.
