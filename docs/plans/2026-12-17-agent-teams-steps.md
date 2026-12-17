# Agent teams: implementation plan

**Goal:** The owner describes the organisation chart of a configuration's agents (main session, teams, leads, members), gives workflow steps to teams, and the next generation holds what makes each lead start its members.

**Architecture:** A team, its rules and its rendering are pure functions in `packages/catalog`. The API stores teams in a table of their own, with membership as foreign keys on the roles, and freezes the complete ones in a generation. `apps/web` shows the chart with `AgentGraph` and edits a team in a form.

**Tech Stack:** zod, Vitest; AdonisJS 7, Lucid, VineJS, Japa; React 19, TanStack Query/Form, coreloom-ui `AgentGraph` (already installed) and `NodeEditor`.

**Spec:** `docs/plans/2026-12-17-agent-teams.md`

## Global Constraints

- Every committed text is in English; `fr` values only in `apps/web/src/messages.ts`. Authorship follows AGENTS.md.
- No new dependency.
- `apps/api` file names are kebab-case; migrations `<timestamp>_<kebab>.ts`; validators use `vine.create`; responses use the typed helpers.
- `apps/web` never imports `@coreloom-uml/catalog`: types come from the API client. Registry files are left as installed.
- The render is pure, and **a configuration without a complete team and without a role for the main session renders the bytes it renders today**.
- Limits: 10 teams a configuration; 1 to 5 members beside the lead; name 100 characters, purpose 300, one line each.
- An agent is in one team at most. The agent whose role the main session takes is in none.
- Flag `agent-teams`, off by default, in force only while `agent-roles` is on too: routes answer 404, nothing of the teams is rendered.
- `apps/api/.adonisjs/client/registry/` is regenerated and committed with the routes.
- One pull request per part (0, then A to C), stacked, each with a `.changeset/*.md`. Never merged by the implementer.
- **Before each pull request, the whole repository's `pnpm lint && pnpm check-types && pnpm test`**, as CI does: the three parts share types.

## Review Focus

1. An agent takes itself for the main session, starts a workflow again or starts itself: every text says who it is for (Task 2).
2. The owner deletes or renames an agent that leads a team a workflow's step names: the team shows as incomplete, the step is marked, the files still render, and a rename breaks nothing (Task 5).
3. A workflow stored before teams existed has steps without `team`: it opens in the editor with nothing to save, and neither opening it nor moving a box makes its files stale (Task 1).
4. An agent of a template, a merge or an import is already in another team: it never ends up in two, and what was changed is said (Tasks 6, 7).
5. A lead or a main session that may not write is above agents that may: no tool's setting stops them, and no screen or file says that the tool refuses the lead something (Tasks 2, 9).

---

## Part 0: before the teams

### Task 0.1: A trial by hand. Ask the owner first, it uses their subscription

Done in Claude Code on 2026-12-17, see the design. Codex waits for a login and does not block the rest.

No code and no commit. It checks the assumption everything rests on.

- [ ] **Step 1:** In a scratch repository, write by hand what Task 2 describes for a lead, two members (parallel, then together) and an `AGENTS.md`: the `Teams` section, the agents' files for Claude Code and Codex.
- [ ] **Step 2:** Give one small task to the team in Claude Code, interactive then `claude -p`, then in Codex. Read who started whom. Try once as a session started with a read-only main role.
- [ ] **Expected:** the lead starts both members, waits, and the main session gets one report; nobody starts itself or a second lead. Write down the tools' versions and what happened in the design.
- [ ] **Step 3:** Correct the texts of Task 2 from what was seen. **If a lead cannot start its members in Claude Code, stop and go back to the owner.** If only Codex cannot, keep going: its leads hand back briefs.

### Task 0.2: Two defects of today's files

**Files:** Modify `packages/catalog/src/targets/claude-code.ts` and its test, snapshots, `e2e/generated-files.test.ts`, `version.ts` and `package.json` (0.28.1)

- The Stop hook runs the checks while a subagent is still working, so on half-written files. `stopCommand` starts with `grep -E '"type": *"subagent"' >/dev/null && exit 0; `: Claude Code gives the hook, on standard input, the tasks still running (`background_tasks`, hooks page).
- `permissionMode: dontAsk` is written for a role that runs the checks without the shell, even when it may write. It refuses every edit that would be asked about, so such an agent cannot edit in the default mode. It is written only when the role lacks `write` too, and the comment (b) says why.

- [ ] **Step 1: Write the failing tests**: the rendered command, run with `sh`, exits 0 without running the check when its input holds a running subagent, and runs it when the list is empty, when it holds a `shell` task, and when `last_assistant_message` quotes `"type": "subagent"`; a role with `read, write, run-checks` has no `permissionMode`, one with `read, run-checks` keeps it.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/catalog test`. Expected: FAIL. **Step 3: Implement. Step 4: Run it again, then** `test:e2e`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(catalog): let subagents finish before the checks, and let an agent that writes edit`, with a changeset, and open pull request 0.

---

## Part A: catalog

### Task 1: The team and a step given to one

**Files:**
- Create: `packages/catalog/src/teams/team.ts`, `team.test.ts`
- Modify, catalog: `src/workflows/workflow.ts`, `problems.ts`, `templates.ts` (its steps get `team: null`), their tests, `src/index.ts`
- Modify, so that the types and the stored workflows follow in the same pull request: `apps/api/app/agent-configs/models/agent-config-workflow.ts` and `workflow-template.ts` (read their graph through `normalizeGraph`), `serializers/agent-config-serializer.ts` (`teams: []` for now), `validators/agent-configs-output.ts` (`missing` of kind `team`), `apps/web/src/lib/workflow-graph.ts` and its test (`team` carried through both ways)

**Interfaces:**
- Produces, in `team.ts`:

```ts
export const TEAM_LIMITS = { perConfig: 10, members: 5, name: 100, purpose: 300, slug: 64 } as const
export const TeamMode = { Together: 'together', Parallel: 'parallel' } as const
/** Agents are named by their slugs. */
export type Team = {
  slug: string; name: string; purpose: string; mode: TeamMode; lead: string; members: string[]
}
/** As stored: without a lead or a member it is incomplete, and left out of the files. */
export type DraftTeam = Omit<Team, 'lead'> & { lead: string | null }
/** Strict: 1 to 5 distinct members, the lead not among them. */
export const teamSchema: z.ZodType<Team>
/** The same, but the lead may be null and the members none. */
export const draftTeamSchema: z.ZodType<DraftTeam>
export type Organisation = { teams: Team[]; head: string | null }
/**
 * Why teams and a head cannot be stored together, or null: a slug or an agent twice, an agent not in
 * `roles`, the head in a team, more than 10 teams.
 */
export function organisationProblem(
  input: { teams: readonly DraftTeam[]; head: string | null }, roles: readonly string[],
): string | null
/** What can be rendered: the complete teams that hold together with those kept before them. */
export function parseOrganisation(
  input: { teams: readonly unknown[]; head: string | null }, roles: readonly string[],
): Organisation
/** Same content, whatever the order of the members. */
export function sameTeam(a: DraftTeam, b: DraftTeam): boolean
```

- Changes in `workflow.ts`: a step is `{ kind: 'step'; instruction: string; role: string | null; team: string | null; tools: string[] }`. The schema reads a missing `team` as `null` and refuses a step that names both a role and a team. `workflowSchema` becomes `z.ZodType<Workflow, WorkflowInput>`, where `WorkflowInput` leaves a step's `team` optional. `normalizeGraph(graph: WorkflowInput['graph']): WorkflowGraph` gives every step its `team`, for graphs read from the database.
- Changes in `problems.ts`: `missingReferences(workflow, held: { roles; teams; tools })` also answers `kind: 'team'`.

- [ ] **Step 1: Write the failing tests.**
  - `team.test.ts`: refuses no member, 6 members, a member twice, the lead among the members, a name of two lines, an unknown key. `organisationProblem` names each of its causes. `parseOrganisation` leaves out the second team that has an agent of the first, but keeps it when the first was itself left out; a team with the head in it; a team naming an unknown agent; an unknown head. `sameTeam` ignores the order of members.
  - `workflow.test.ts`: `a step without team reads as null`; `a step cannot name an agent and a team`; `sameWorkflowContent` is `false` when only `team` changes.
  - `problems.test.ts`: a step whose team is not held is `{ nodeId, kind: 'team', slug }`.
  - `workflow-graph.test.ts` (web): a graph with a step given to a team comes back equal (`sameGraph`).
  - `agent-config-workflows.spec.ts` (API): a row whose steps have no `team` is answered with `null`, and moving a box of it does not change the revision.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/catalog exec vitest run --dir src teams workflows`. Expected: FAIL, `team.ts` missing.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check-types && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(catalog): teams of agents, and workflow steps given to one`.

### Task 2: Rendering

**Files:**
- Create: `packages/catalog/src/render/team.ts`, `team.test.ts`
- Modify: `render/render-agent-context.ts`, `render/role.ts`, `render/workflow.ts`, `sections.ts`, `targets/types.ts`, `targets/claude-code.ts`, `targets/codex.ts`, `targets/generic.ts`, `catalog.test.ts` (three tests hold the order of the sections), their tests and snapshots, `version.ts` and `package.json` (0.29.0)

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `AgentContextInput` gets `teams?: readonly Team[]` and `head?: string` (a role's slug), absent from inputs stored before.
  - `Section.Teams = 'Teams'`, in `RESERVED_SECTIONS` and in `sectionOrder` right after `Workflow`, so that a change to it is named as such in the impact. `ruleSections` leaves it out like `Project notes`, and the renderer ignores a rule that names it: nobody's own rule lands there.
  - In `render/team.ts`:

```ts
export type RolePlace =
  | { kind: 'lead'; team: Team; below: Role[] }          // its members
  | { kind: 'head'; below: Role[] }                      // every other agent
  | { kind: 'member'; team: Team; lead: Role }
export function placeOf(slug: string, organisation: Organisation, roles: readonly Role[]): RolePlace | null
/** The rights a session needs so that everyone it starts can work: its own and those below. */
export function reach(role: Role, place: RolePlace | null): Right[]
/** The `Teams` section; null without a team nor a head, or when no agent has a file. */
export function renderTeams(organisation: Organisation, roles: readonly Role[], files: ReadonlyMap<string, string[]>): string | null
/** The `## Team` section of a lead's or a member's file. */
export function teamLines(place: RolePlace, options: { mayWrite: boolean; claudeCode: boolean }): string | null
```

  - `RoleContext` gets `place: RolePlace | null`; `renderRoleBody`'s options get `team?: string | null`, the text of `teamLines`, rendered after `Scope`.
  - `WorkflowContext` gets `teams: readonly { slug: string; name: string; lead: WorkflowRole }[]`.
  - `renderAgentContext` parses the roles and renders their files before AGENTS.md, which needs their paths, and still pushes them at the same place: the order of `files` does not change.

**The texts**, as corrected by Task 0.1. Names, purposes and descriptions go through `inlineMarkdown`.

The `Teams` section, one paragraph a number:
1. `This section is for the main session, the one the person talks to. Skip it if another agent started you, or if you were started as one of this project's agents: follow that agent's file instead.` With a head, ``(other than `<head>`)`` after `agents`.
2. `You are in charge of every team below.` With a head: ``Read `<file>` first and act as it says.`` (its files joined with ` or `). A head without a team gives this sentence and the first paragraph only.
3. ``To hand work to a team, pick the one whose purpose fits, and start its lead with the whole task and what it needs to know: it sees nothing of this conversation. Tell it that it is the lead and does this task only. Its report may come in a later turn: until then, change no file and start nothing that depends on it.``
4. `Do a small task yourself: a team costs several times the tokens of one agent.` With a head: `Give a small task to one agent rather than a team: a team costs several times the tokens of one agent.`
5. `When a lead hands back one brief per member, start each member with its brief, then start the lead again with its plan and their results. When its report opens with a question, ask the person, then start it again with its report and the answer.`
6. ``If your tool cannot start agents, do the work yourself: read the lead's file, then that of each member you need, and take their parts in turn, without handing back briefs. Their files are in `<folder>`.`` (folders joined with ` or `)
7. A list: ``- **<name>**: <purpose> Lead: `<slug>`. Members: `<slug>`, `<slug>`.``

The `Workflow` section opens, when there are a team and a workflow: `Workflows are for the main session. If another agent started you, start none: do the task you were given.`

A lead's `## Team`:
1. `You lead the team **<name>**: <purpose>`
2. `Do only the task you were given. Start no workflow from AGENTS.md, and never start an agent of your own name or the one that started you.`
3. ``Its members: `` then a list ``- `<slug>` (<name>): <description>``
4. Together: `You were given this task because it is worth a team. Work on it together, in this order:` then a numbered list: `Ask each member whose field the task touches for advice. They write no file at this point.` / `Produce the result yourself.` / `Have those members review it, and correct it from what they say. Do this twice at most, and never skip the first review.` / `Report, with any disagreement that is still open.` Parallel: `You were given this task because it is worth a team: what falls in a member's field goes to that member, even when you could do it yourself. Split the task into parts that touch different files, naming in each brief the files that member may change. Do two parts that need the same file one after the other. Once all are done, put the results together and check the whole.`
5. When it may not write: `You may not change files yourself: a member that may does it from your brief, and otherwise the document goes in your report.`
6. `Start your own members only, and leave out only one whose field the task does not touch. Give each a brief that stands on its own: it sees nothing of your conversation. Wait for every result before you report.` In Claude Code's file only: ``When your `Agent` tool offers `run_in_background`, set it to `false`, and start several members in one message when they work at the same time.``
7. `If another agent started you, you cannot ask the person: when a question blocks you, stop and put it first in your report.`
8. `If you cannot start an agent, hand back your plan and one brief per member, once. Started again with their results, finish the task alone.`

A member's `## Team`: ``You work in the team **<name>**, led by `<lead>`. Start no other agent and no workflow. Hand your result back to the agent that started you, and your questions with it.`` Parallel, in addition: `Other members may be changing other files in this same folder. Change only the files your brief names. When a check fails because of a file that is not yours, say so and leave it. Do not commit unless your brief tells you to.`

A step given to a team, in place of the agent's line: ``Team: **<name>**, led by **<lead name>**. Hand this step to it as the `Teams` section of AGENTS.md says: the `<lead>` agent gets this step's instruction and what the earlier steps produced, and does this step only.`` When no agent has a file, there is no such section: `Team: **<name>**.`

**Targets.**
- Claude Code: `Agent` ends the `tools` list of a lead and of the head; the head gets `Skill` before it, since `claude --agent` limits the session to that list and the workflows are skills. For both, `enforced` and `enforcedTools` are `[]`, and all their denied rights and tools go to `instructionRights` and `instructionTools`. The template's comment says why, quoting the subagents page ("any type list inside the parentheses is ignored") with the date it was read.
- Codex: the launch command of a lead and of the head takes its sandbox, its network access and its `web_search` from `reach`; `mcp_servers.<name>.enabled=false` only for servers that neither it nor anyone below may use.

- [ ] **Step 1: Write the failing tests.**
  - `render-agent-context.test.ts`: `without a team nor a head, the bytes are those of today` (existing snapshots unchanged); `the Teams section opens by saying who it is for`; a head alone; a head with two targets names both its files; a team with an unknown member is left out everywhere; `with Cursor alone there is no Teams section and no empty file name`; `an owner's rule cannot land in Teams`; `the Workflow section says who it is for once there is a team`; `a name or a description holding a heading, raw HTML or a marker stays in its line`.
  - `team.test.ts`: the lead's text in each mode, with and without `write`; the member's text in each mode; `placeOf` for a lead, a member, the head and an agent of no team; `reach`.
  - `workflow.test.ts`: a step given to a team; a step whose team is not held has no agent line.
  - `claude-code.test.ts`: `a lead and the head may start agents, a member may not`; `nothing is enforced for a lead that cannot run commands`; a member keeps what it had enforced.
  - `codex.test.ts`: a read-only lead with a member that writes, and a read-only head above a team that writes, are launched in `workspace-write`.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/catalog test`. Expected: the new ones fail, no existing snapshot changes.
- [ ] **Step 3: Implement**, and bump the version in both files.
- [ ] **Step 4: Add to `e2e/generated-files.test.ts`**: a team of a lead and a member, whose files Claude Code and Codex both list, the lead's `tools` being `Read, Grep, Glob, Agent`; and the launch command of a read-only lead with a writing member, taken by Codex.
- [ ] **Step 5: Run** `pnpm --filter @coreloom-uml/catalog test:e2e && pnpm lint && pnpm check-types && pnpm test`. Expected: PASS (Codex's cases skipped locally when absent).
- [ ] **Step 6: Commit** `feat(catalog): render the teams, their leads and their members`, with `.changeset/agent-teams-catalog.md`, and open pull request A.

---

## Part B: API

### Task 3: Flag and tables

**Files:**
- Modify: `packages/feature-flags/src/flags.ts` (`AgentTeams: 'agent-teams'`, off), its test
- Create: `apps/api/database/migrations/1736400000000_create-agent-config-teams-table.ts`, `1736400000001_add-teams-to-workflow-templates-table.ts`, `app/agent-configs/models/agent-config-team.ts`, `app/agent-configs/services/teams-flag.ts`
- Modify: models `agent-config-role.ts` (`teamId`), `agent-config.ts` (`headRoleId`, `teams`), `workflow-template.ts` (`teams`), `database/schema.ts` (generated by the migrations, committed)

**Interfaces:**
- Produces:
  - `agent_config_teams`: `id`; `agent_config_id` (cascade); `slug` (64), unique with it; `name` (100); `purpose` (300); `mode` (20); `lead_role_id` nullable and unique, `agent_config_roles.id`, set null; timestamps.
  - `agent_config_roles.team_id` nullable, set null. A lead's `team_id` is its team's. `agent_configs.head_role_id` nullable, set null. `workflow_templates.teams` jsonb, not null, default `[]`.
  - `agentTeamsEnabled(user: User): Promise<boolean>` (both flags) and `AGENT_TEAMS_NOT_FOUND`.

- [ ] **Step 1:** Write them. `down()` drops the added columns before the table.
- [ ] **Step 2: Run** `node ace migration:run && node ace migration:rollback && node ace migration:run` in `apps/api`, then `pnpm --filter @coreloom-uml/feature-flags test`. Expected: both pass.
- [ ] **Step 3: Commit** `feat(api): tables of the agent teams`.

### Task 4: Writing teams

**Files:**
- Create: `app/agent-configs/services/agent-teams.ts`, `services/slugs.ts` (`slugOf` and `unusedName`, moved out of `agent-workflows.ts`), `controllers/agent-config-teams-controller.ts`, `tests/functional/agent-configs/agent-config-teams.spec.ts`, `agent-config-teams-concurrency.spec.ts`
- Modify: `services/agent-workflows.ts` and `workflow-templates.ts` (that import), `start/routes.ts`, `validators/agent-configs-input.ts`, `constants/agent-config.ts` (`AGENT_TEAMS_MAX`)

**Interfaces:**
- Produces, in `agent-teams.ts`, the only writer of teams, of `team_id` and of `head_role_id`:

```ts
export type TeamFields = Omit<Team, 'slug'>
type NotFound = { error: { message: string } }
export type TeamOutcome = { notFound: NotFound } | { refused: Refusal } | { config: AgentConfig; team: AgentConfigTeam }
export type HeadOutcome = { notFound: NotFound } | { refused: Refusal } | { config: AgentConfig; head: string | null }
/** In id order, with its agents in id order. A lead whose `team_id` is not this team reads as null. */
export function teamsOf(config: AgentConfig, client?: TransactionClientContract): Promise<{ row: AgentConfigTeam; team: DraftTeam }[]>
/** `slug`: a template's, so that its steps keep naming the team. The route never sends one. */
export function createTeam(configId: number, user: User, fields: TeamFields & { slug?: string }, client?: TransactionClientContract): Promise<TeamOutcome>
export function updateTeam(configId: number, teamId: number, user: User, fields: Partial<TeamFields>, client?: TransactionClientContract): Promise<TeamOutcome>
export function removeTeam(configId: number, teamId: number, user: User, client?: TransactionClientContract): Promise<NotFound | null>
/** The role the main session takes, or null for none. */
export function setHead(configId: number, user: User, role: string | null, client?: TransactionClientContract): Promise<HeadOutcome>
/** For a merge and an import: stores teams that `organisationProblem` found nothing against. */
export function insertTeams(config: AgentConfig, teams: readonly DraftTeam[], head: string | null, trx: TransactionClientContract): Promise<void>
```

  - Each write locks the configuration, checks the whole team with `teamSchema`, and calls `bumpRevision` only when `sameTeam` says something changed. The slug comes from the name at creation and never changes.
  - A member taken from another team moves. Refused with 422 and the reason: an agent the configuration does not hold, the lead of another team, the head, an 11th team. `setHead` refuses an agent that is in a team. A former lead left out of the team loses its `team_id`.
  - `teamFields()` in the validators (bounds, `withoutMarkers()`) serves the routes and, in Task 7, the import.
  - Routes, beside those of the roles, with the same guards and `router.matchers.number()`: `POST /agent-configs/:id/teams`, `PATCH` and `DELETE /agent-configs/:id/teams/:teamId` (answers `{ team, impact }`), `PUT /agent-configs/:id/head` with `{ role: string | null }` (answers `{ head, impact }`). 404 while `agentTeamsEnabled` is false.

- [ ] **Step 1: Write the failing tests**: create, change and delete a team; `a member moves from its former team`; `a replaced lead leaves the team`; the lead of another team, the head, an unknown agent, an 11th team and a marker in the purpose are refused; the same members in another order do not change the revision; another account's configuration is a 404; each flag off alone is a 404. In the concurrency spec, without the global transaction (its accounts and clean-up as in `tests/functional/architecture-proposals/concurrency.spec.ts`): the same agent sent at once to two teams ends in one.
- [ ] **Step 2: Run** `node ace test functional --files="**/agent-config-teams*.spec.ts"`. Expected: FAIL, 404 on every route.
- [ ] **Step 3: Implement**, then regenerate the client registry. **Step 4: Run** it again, then `node ace test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): teams of agents in the conventions`.

### Task 5: Reading teams, and generating with them

**Files:**
- Modify: `serializers/agent-config-serializer.ts`, `validators/agent-configs-output.ts`, `services/agent-context.ts`, `services/owned-agent-config.ts`, `tests/functional/agent-configs/agent-config-teams.spec.ts`

**Interfaces:**
- The configuration's detail gets `teams: (DraftTeam & { id; complete: boolean; createdAt; updatedAt })[]` and `head: string | null`. A workflow's `missing` is of `kind: 'team'` when the team does not exist or is incomplete.
- `AgentConfigInputs` gets `teams?: Team[]` (complete ones, in id order) and `head?: string`, both keys absent when there is nothing to say; `render` hands them to the catalog.
- With `agent-teams` off for the configuration's owner, whatever is stored: `teams` is `[]`, `head` is `null`, a step's team is in `missing`, and nothing of them is in the inputs.

- [ ] **Step 1: Write the failing tests**: the detail answers teams and head; `deleting the lead leaves the team incomplete, marks the step and keeps it out of the files`; `renaming an agent keeps it in its team`; a generation holds the lead's `## Team`; a configuration without teams is not stale after the upgrade; the flag turned off hides stored teams everywhere.
- [ ] **Step 2: Run** the spec. Expected: FAIL. **Step 3: Implement**, registry included. **Step 4: Run** `node ace test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): generate the files of the teams`.

### Task 6: Templates

**Files:**
- Modify: `services/workflow-templates.ts`, `services/agent-workflows.ts`, `controllers/agent-config-workflows-controller.ts`, the two serializers' template output, `tests/functional/agent-configs/workflow-templates.spec.ts`

This task can be dropped without touching the others: a template would then give a team's step to its lead. It is kept because the approved design asks for it.

**Interfaces:**
- Consumes: `createTeam`, `teamsOf`.
- Produces:
  - A template keeps `teams: Team[]`, those its steps name (complete ones), and in `roles` the agents of those teams next to those its steps name. Changing a template drops the teams and agents no step needs any more. `WorkflowTemplateOutput` gets `teams`.
  - Starting from a template with `withRoles`: the missing agents, then the teams, each with the template's own slug. A team whose slug the configuration holds is used as it is; incomplete, its step is in `missing` until the owner completes it. Otherwise it is created, unless one of its agents is in a team already or is the head: its steps then go to its lead. More than 10 teams in all is refused with 422 before anything is written, as for the agents.
  - Without `withRoles`, or with `agent-teams` off, no team is created: a step goes to the held team of that slug, else to its lead when it is held, else to nobody.
  - `POST …/workflows` answers `{ workflow, impact, ledInstead: string[] }`: the names of the teams whose steps went to their lead.

- [ ] **Step 1: Write the failing tests**: saving a workflow with a team as a template keeps the team and its three agents; starting from it in an empty configuration gives the same teams; `a team renamed since keeps its step`; starting twice creates one team; a held incomplete team of that slug is used and the step is marked; a member already in another team sends the step to the lead and `ledInstead` names the team; the flag off too; 20 agents and 10 teams refuse and write nothing.
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement**, registry included. **Step 4: Run** `node ace test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): workflow templates carry their teams`.

### Task 7: Merge, export and import

**Files:**
- Modify: `services/agent-config-merge.ts`, `services/agent-config-writes.ts`, `validators/agent-configs-input.ts` and `-output.ts`, `app/assistant/actions/agent-config-actions.ts` (`choices.teams`), `app/transfers/validators/transfers-input.ts`, `services/export-bundle.ts`, `services/import-bundle.ts`, their specs

**Interfaces:**
- Produces:
  - `MergeSource` gets `teams: DraftTeam[]` and `head: string | null`; `MergeChoices` and `AgentMergeConflictsOutput` get `teams`, a conflict's `description` being the purpose; two teams of one slug are the same when `sameTeam` says so. After the choices, the teams are walked in the sources' order: an agent already taken, or the head, is taken out of the later team, which may become incomplete. The head is the first source's that has one; an agent that is the head is taken out of every team. More than 10 teams is refused like the other limits. The merge's answer gets `changedTeams: string[]`, the names of the teams that lost an agent.
  - In the file, a configuration may hold `teams` and `head`, both optional, `TRANSFER_VERSION` unchanged. An import goes through `insertTeams` after the roles and before the workflows. Teams take their bounds from `teamFields()`, and what `organisationProblem` answers refuses the whole file (`ImportRefusal`, 422). With `agent-teams` off, they are left out both ways and `skipped.teams` counts them.

- [ ] **Step 1: Write the failing tests**: merging the same team twice gives one; its members in another order are no conflict; two contents are one, settled by a choice; an agent in two teams stays in the first and `changedTeams` names the second; the export's round trip keeps teams, an incomplete one and the head; an older file imports; an agent in two teams, a slug twice, a head in a team and a marker in a purpose each refuse the file with 422 and leave nothing; the flag off counts them.
- [ ] **Step 2: Run** `node ace test functional --files="**/agent-config-merge.spec.ts" --files="**/transfers.spec.ts"`. Expected: FAIL.
- [ ] **Step 3: Implement. Step 4: Run** `node ace test` and lint and types. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): teams in merges, exports and imports`, with `.changeset/agent-teams-api.md`, and open pull request B on A.

---

## Part C: web

### Task 8: The data

**Files:**
- Create: `apps/web/src/lib/agent-teams.ts` (hooks `useCreateTeam`, `useUpdateTeam`, `useDeleteTeam`, `useSetHead`, as in `agent-workflows.ts`), `apps/web/src/lib/team-chart.ts`, `team-chart.test.ts`

**Interfaces:**
- `teamChart(config: Pick<AgentConfig, 'roles' | 'teams' | 'head'>, mainSession: string): { agents: AgentGraphNode[]; edges: AgentGraphEdge[]; teams: AgentGraphTeam[] }`: the node `:main` on top (no slug can be that), with the head's name as its `role`; the head is drawn nowhere else. A `delegates` edge goes to each lead and to each agent of no team, and from each lead to its members. The members of a team without a lead hang from `:main`.
- `teamBlocker(config): 'agents' | 'full' | null`: why no team can be made, fewer than two agents that are neither the head nor a lead, or 10 teams.
- [ ] **Step 1: Write the failing tests**: the chart of two teams, a free agent and a head; of an incomplete team; with an agent whose slug is `main`; each answer of `teamBlocker`.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/web exec vitest run src/lib`. Expected: FAIL. **Step 3: Implement. Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): the teams' data and their chart`.

### Task 9: The Teams section

**Files:**
- Create: `apps/web/src/agent-configs/agent-config-teams.tsx`, `team-form.tsx`
- Modify: `catalog.ts` (section `teams`, after `roles`), `agent-config-summary.tsx`, `agent-config-roles.tsx` (a badge with the agent's team; deleting a lead says its team becomes incomplete), `merge-agent-configs.tsx` (the conflicts, and `changedTeams` in a warning toast), `src/transfers/import-export-section.tsx`, `messages.ts`

**Interfaces:**
- Consumes: Task 8.
- Produces: `TeamForm({ configId, config, team, onDone }: { configId: number; config: AgentConfig; team?: AgentTeam; onDone: (team?: AgentTeam) => void })`, used in a dialog here and in Task 10.

What it shows, behind `useFeature('agent-teams')` and `agent-roles`:
- The chart (`AgentGraph`, `legend={false}`, `defaultView="graph"` from the `md` width up, its props memoised), then the list: name, purpose, lead, members, way of working, an "Incomplete" badge. Edit and delete on each, deletion through `Popconfirm`. The chart is for reading.
- "Role of the main session": a select of the agents in no team, with "None", saved at once.
- The form: name, purpose, lead (select), members (`MultiSelect`, 5 at most), way of working (two radio cards with one sentence each). Choosing a lead takes it out of the members and of their options. An incomplete team says "Choose a lead" or "Choose a member" on the field.
- An agent's other team is in its label. The lead of another team and the head are disabled, and the field's description says who cannot be chosen and why, since a disabled option is not read out. Under the members: "Will leave the team X", and "which becomes incomplete" when it was the last one.
- Under the lead, and under the main session's role: "It can start other agents, so what it may not do is asked of it, no longer blocked by the tool." The roles' `matrixHint` says it too. With "together" and a lead without the `write` right: the team will hand back a document, not code. One line on cost.
- `teamBlocker`: an empty state that sends to the Agents section, or the limit.
- When none of the configuration's tools gets agent files: a note that teams will not be in the files.

- [ ] **Step 1: Write the screens**, with every text in `messages.ts` (`en` and `fr`).
- [ ] **Step 2: Run** `pnpm turbo lint check-types build --filter=@coreloom-uml/web`. Expected: PASS.
- [ ] **Step 3: Try it in Chromium** on a local API: create, edit, move a member, complete an incomplete team, delete a lead, set the head; light, dark, 390 px, keyboard only, French and English; axe on the section and the form. Expected: axe finds nothing new.
- [ ] **Step 4: Commit** `feat(web): the organisation chart of a configuration's agents`.

### Task 10: Teams in the workflow editor and the templates

**Files:**
- Create: `apps/web/src/agent-configs/workflow-who-field.tsx`
- Modify: `src/lib/workflow-graph.ts` and its test, `workflow-kinds.tsx`, `agent-config-workflow-editor.tsx`, `agent-config-workflows.tsx`, `workflow-templates.tsx`, `workflow-template-item.tsx`, `messages.ts`

**Interfaces:**
- In `workflow-graph.ts`, the editor's step data holds `who` in place of `role` and `team`: `NO_CHOICE`, `role:<slug>` or `team:<slug>`, in this task so that the field and the conversion change together.
- `useWorkflowKinds({ roles, teams, tools, newTeam?, readOnly? })`. The field is `type: 'custom'`: a select in two groups, Agents and Teams, disabled when `readOnly` (the templates' preview). The card's summary is the name of the agent or the team. An incomplete team is listed as "(incomplete)", and a slug that no longer exists stays as an option.
- Under the select, a "New team…" button, when `newTeam` is given and the flag is on; with a `teamBlocker`, it is disabled and the reason is written: "A team needs two agents. Save this workflow, then add them in the Agents section." It opens `TeamForm` in a dialog the field owns; once saved, the field takes the new team. Focus goes back to the button.
- With a team chosen, one line on its cost.
- A template's editor offers `template.roles` and `template.teams`, and no "New team…".
- `missing` of kind `team` says either that the team no longer exists or that it needs a lead and a member, from `config.teams`. After a start from a template, `ledInstead` is said in a warning toast. The checkbox "add its agents" says "add its agents and teams" when the template has some.

- [ ] **Step 1: Write the failing test**: a graph with an agent, a team and nobody comes back equal (`sameGraph`), also from one stored without `team`. **Step 2: Implement, then run** lint, types, unit tests and build of `apps/web`. Expected: PASS.
- [ ] **Step 3: Try it in Chromium**: give a step to a team, create one from the step with unsaved changes on the drawing, try it with no agent yet, with the keyboard alone and at 390 px, save as a template, start from it in another configuration; then `coreloom-uml pull` in a scratch repository and read the files.
- [ ] **Step 4: Commit** `feat(web): give a workflow's step to a team`.

### Task 11: AGENTS.md, whole checks, pull request

- [ ] **Step 1:** Add an "Agent teams" rule to AGENTS.md: where a team lives, its only writer, one team per agent, incomplete teams, nothing enforced for a lead, what opens the `Teams` section and why. Correct what it says of the roles' enforced rights and of the merge.
- [ ] **Step 2: Run** `pnpm lint && pnpm check-types && pnpm test && node scripts/check-agent-files.mjs`. Expected: PASS.
- [ ] **Step 3:** One fresh review of the whole branch, one fix pass.
- [ ] **Step 4:** `.changeset/agent-teams-web.md`, then open pull request C on B.
- [ ] **Step 5: Ask the owner before this one, it uses their subscription:** Task 0.1 again, on generated files. Write the result and the date in the two target templates' comments.

The flag stays off until C is merged and Step 5 is done.

## What the reviews proposed and the plan does not do

- Postponing the templates' teams and settling merges without asking: both are in the approved design. The first is a task of its own (6), easy to drop.
- `Agent(<members>)` in a lead's tools: ignored in a subagent, where leads run; it would only suggest a limit.
