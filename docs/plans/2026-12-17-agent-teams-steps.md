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
- One pull request per part (A to C), stacked, each with a `.changeset/*.md`. Never merged by the implementer.

## Review Focus

1. A subagent reads AGENTS.md and takes itself for the main session: the `Teams` section opens by saying who it is for (Task 2).
2. The owner deletes or renames an agent that leads a team a workflow's step names: the team shows as incomplete, the step is marked, the files still render, and a rename breaks nothing (Tasks 4, 5).
3. A workflow stored before teams existed has steps without `team`: it opens in the editor with nothing to save, and its files do not turn stale because of it (Tasks 1, 4).
4. An agent of a template, a merge or an import is already in another team: it never ends up in two, and what was changed is said (Tasks 5, 6).
5. A lead that may not write leads members that may: no screen and no file says that the tool refuses it something (Tasks 2, 8).

---

## Part A: catalog

### Task 1: The team and a step given to one

**Files:**
- Create: `packages/catalog/src/teams/team.ts`, `packages/catalog/src/teams/team.test.ts`
- Modify: `packages/catalog/src/workflows/workflow.ts`, `problems.ts`, `templates.ts` (its steps get `team: null`), their tests, `packages/catalog/src/index.ts`

**Interfaces:**
- Produces, in `team.ts`:

```ts
export const TEAM_LIMITS = { perConfig: 10, members: 5, name: 100, purpose: 300, slug: 64 } as const
export const TeamMode = { Together: 'together', Parallel: 'parallel' } as const
/** Agents are named by their slugs. */
export type Team = {
  slug: string; name: string; purpose: string; mode: TeamMode; lead: string; members: string[]
}
/** Strict: 1 to 5 distinct members, the lead not among them. */
export const teamSchema: z.ZodType<Team>
export type Organisation = { teams: Team[]; head: string | null }
/**
 * The teams that can be rendered: each passes `teamSchema`, has a slug of its own, and all its agents
 * are in `roles`, in no earlier team and not the head. The head is kept only when it is in `roles`.
 */
export function parseOrganisation(
  input: { teams: readonly unknown[]; head: string | null }, roles: readonly string[],
): Organisation
```

- Changes in `workflow.ts`: a step is `{ kind: 'step'; instruction: string; role: string | null; team: string | null; tools: string[] }`. The schema reads a missing `team` as `null` and refuses a step that names both a role and a team. `workflowSchema` becomes `z.ZodType<Workflow, WorkflowInput>`, where `WorkflowInput` leaves a step's `team` optional. `normalizeGraph(graph: WorkflowInput['graph']): WorkflowGraph` gives every step its `team`, for graphs read from the database.
- Changes in `problems.ts`: `missingReferences(workflow, held: { roles; teams; tools })` also answers `kind: 'team'`.

- [ ] **Step 1: Write the failing tests.**
  - `team.test.ts`: refuses no member, 6 members, a member twice, the lead among the members, a name of two lines, an unknown key. `parseOrganisation` leaves out the second team that has an agent of the first, a team with the head in it, a team naming an unknown agent, and an unknown head.
  - `workflow.test.ts`: `a step without team reads as null`; `a step cannot name an agent and a team`; `sameWorkflowContent` is `false` when only `team` changes.
  - `problems.test.ts`: a step whose team is not held is `{ nodeId, kind: 'team', slug }`.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/catalog exec vitest run --dir src teams workflows`. Expected: FAIL, `team.ts` missing.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** Step 2's command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(catalog): teams of agents, and workflow steps given to one`.

### Task 2: Rendering

**Files:**
- Create: `packages/catalog/src/render/team.ts`, `team.test.ts`
- Modify: `render/render-agent-context.ts`, `render/role.ts`, `render/workflow.ts`, `sections.ts`, `targets/types.ts`, `targets/claude-code.ts`, `targets/codex.ts`, `targets/generic.ts`, their tests and snapshots, `version.ts` and `package.json` (0.29.0)

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `AgentContextInput` gets `teams?: readonly Team[]` and `head?: string` (a role's slug), absent from inputs stored before.
  - `Section.Teams = 'Teams'`, in `RESERVED_SECTIONS` and in `sectionOrder` right after `Workflow`, so that a change to it is named as such in the impact.
  - In `render/team.ts`:

```ts
export type RolePlace =
  | { kind: 'lead'; team: Team; members: { slug: string; name: string; description: string }[]; rights: Right[] }
  | { kind: 'member'; team: Team; lead: { slug: string; name: string } }
  | { kind: 'head' }
/** `rights` of a lead: its own and its members', each once, in the order of RIGHTS. */
export function placeOf(slug: string, organisation: Organisation, roles: readonly Role[]): RolePlace | null
/** The `Teams` section, or null. `headFiles` are the files of the head's role. */
export function renderTeams(organisation: Organisation, roles: readonly Role[], headFiles: readonly string[]): string | null
/** The `## Team` section of a lead's or a member's file. */
export function teamLines(place: RolePlace): string | null
```

  - `RoleContext` gets `place: RolePlace | null`; `renderRoleBody`'s options get `place?: RolePlace | null`, rendered after `Scope`.
  - `WorkflowContext` (in `render/workflow.ts`) gets `teams: readonly { slug: string; name: string; lead: WorkflowRole }[]`.

**The texts.** Names and purposes go through `inlineMarkdown`, as every typed text does.

- The `Teams` section, one paragraph a line here:
  1. `This section is for the session the person talks to. If another agent started you, skip it and do the task you were given.`
  2. With a head: ``You are in charge of every team below. Read `<file>` first and act as it says.`` (files joined with ` or `). Without one: `You are in charge of every team below.` With a head and no team: ``Read `<file>` first and act as it says.``
  3. With a team: `Hand a piece of work to the team whose purpose fits it: start its lead with the whole task, and wait for its report. Do a small task yourself: a team costs several times the tokens of one agent.`
  4. A list: ``- **<name>**: <purpose> Lead: `<slug>`. Members: `<slug>`, `<slug>`.``
- A lead's `## Team`:
  1. `You lead the team **<name>**: <purpose>`
  2. ``Its members: `` then a list ``- `<slug>` (<name>): <description>``
  3. Together: `When you are given a task for your team: ask each member the task needs for advice in its field, produce the result yourself, then have those members review it, twice at most. Put a disagreement that is still open in your report.` Parallel: `When you are given a task for your team: split it into parts that touch different files, give one to each member the task needs, wait for all of them, put the results together and check the whole. Do two parts that need the same file one after the other.`
  4. `Start your own members only, and only those the task needs. Give each a brief that stands on its own: it sees nothing of your conversation. Wait for every result before you report.`
  5. `If you cannot start an agent, hand back one brief per member instead, each ready to be given to it, and say that you are waiting for their results.`
- A member's `## Team`: ``You work in the team **<name>**, led by `<lead>`. Start no other agent. Hand your result back to the agent that started you, and your questions too: it answers them or takes them to the person.``
- A step given to a team, in place of the agent's line: ``Team: **<name>**, led by **<lead name>**. Start the `<lead>` agent with this whole step, tell it to lead its team on it, and wait for its report. If it hands back briefs for its members, start each member with its brief, then give their results to the lead. If your tool cannot start agents, read <files> and act as it says, then take each member's part in turn.``

**Targets.**
- Claude Code: `Agent` ends the `tools` list of a lead and of the head. For both, `enforced` and `enforcedTools` are `[]`, and all their denied rights and tools go to `instructionRights` and `instructionTools`. The template's comment says why, quoting the subagents page ("any type list inside the parentheses is ignored") with the date it was read.
- Codex: a lead's launch command takes its sandbox and its `web_search` from `place.rights`; `mcp_servers.<name>.enabled=false` only for servers no agent of the team may use.

- [ ] **Step 1: Write the failing tests.**
  - `render-agent-context.test.ts`: `without a team nor a head, the bytes are those of today` (existing snapshots unchanged); `the Teams section opens by saying who it is for`; a head alone; a head with two targets names both its files; a team with an unknown member is left out everywhere; `a name holding a heading, raw HTML or a marker stays in its line`.
  - `team.test.ts`: the lead's text in each mode; the member's text; `placeOf` for a lead, a member, the head and an agent of no team.
  - `workflow.test.ts`: a step given to a team; a step whose team is not held has no agent line.
  - `claude-code.test.ts`: `a lead and the head may start agents, a member may not`; `nothing is enforced for a lead that cannot run commands`; a member keeps what it had enforced.
  - `codex.test.ts`: a read-only lead with a member that writes is launched in `workspace-write`.
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/catalog test`. Expected: the new ones fail, no existing snapshot changes.
- [ ] **Step 3: Implement**, and bump the version in both files.
- [ ] **Step 4: Add to `e2e/generated-files.test.ts`**: a team of a lead and a member, whose files Claude Code and Codex both list, the lead's `tools` being `Read, Grep, Glob, Agent`; and the launch command of a read-only lead with a writing member, taken by Codex.
- [ ] **Step 5: Run** `pnpm --filter @coreloom-uml/catalog test && pnpm --filter @coreloom-uml/catalog test:e2e && pnpm turbo lint check-types --filter=@coreloom-uml/catalog`. Expected: PASS (Codex's cases skipped locally when absent).
- [ ] **Step 6: Commit** `feat(catalog): render the teams, their leads and their members`, with `.changeset/agent-teams-catalog.md`, and open pull request A.

---

## Part B: API

### Task 3: Flag and tables

**Files:**
- Modify: `packages/feature-flags/src/flags.ts` (`AgentTeams: 'agent-teams'`, off), its test
- Create: `apps/api/database/migrations/1736400000000_create-agent-config-teams-table.ts`, `1736400000001_add-teams-to-workflow-templates-table.ts`, `app/agent-configs/models/agent-config-team.ts`, `app/agent-configs/services/teams-flag.ts`
- Modify: models `agent-config-role.ts` (`teamId`), `agent-config.ts` (`headRoleId`, `teams`), `workflow-template.ts` (`teams`), `agent-config-workflow.ts` and `workflow-template.ts` (read their graph through `normalizeGraph`)

**Interfaces:**
- Produces:
  - `agent_config_teams`: `id`; `agent_config_id` (cascade); `slug` (64), unique with it; `name` (100); `purpose` (300); `mode` (20); `lead_role_id` nullable, `agent_config_roles.id`, set null; timestamps.
  - `agent_config_roles.team_id` nullable, set null. A lead's `team_id` is its team's. `agent_configs.head_role_id` nullable, set null. `workflow_templates.teams` jsonb, not null, default `[]`.
  - `agentTeamsEnabled(user: User): Promise<boolean>` (both flags) and `AGENT_TEAMS_NOT_FOUND`.

- [ ] **Step 1:** Write them. `down()` drops the added columns before the table.
- [ ] **Step 2: Run** `node ace migration:run && node ace migration:rollback && node ace migration:run` in `apps/api`, then `pnpm --filter @coreloom-uml/feature-flags test`. Expected: both pass.
- [ ] **Step 3: Commit** `feat(api): tables of the agent teams`.

### Task 4: Writing teams, and generating with them

**Files:**
- Create: `app/agent-configs/services/agent-teams.ts`, `app/agent-configs/controllers/agent-config-teams-controller.ts`, `tests/functional/agent-configs/agent-config-teams.spec.ts`
- Modify: `start/routes.ts`, `validators/agent-configs-input.ts`, `validators/agent-configs-output.ts`, `serializers/agent-config-serializer.ts`, `services/agent-context.ts`, `services/agent-roles.ts`, `services/owned-agent-config.ts`, `constants/agent-config.ts` (`AGENT_TEAMS_MAX`)

**Interfaces:**
- Produces, in `agent-teams.ts`, the only writer of teams, of `team_id` and of `head_role_id`:

```ts
/** A team as stored: without a lead or a member it is incomplete, and left out of the files. */
export type StoredTeam = Omit<Team, 'lead'> & { lead: string | null }
export type TeamFields = Omit<Team, 'slug'>
export type TeamOutcome = { notFound: … } | { refused: Refusal } | { config: AgentConfig; team: AgentConfigTeam }
/** In id order, with its agents in id order. */
export function teamsOf(config: AgentConfig, client?): Promise<{ row: AgentConfigTeam; team: StoredTeam }[]>
export function createTeam(configId: number, user: User, fields: TeamFields, client?): Promise<TeamOutcome>
export function updateTeam(configId: number, teamId: number, user: User, fields: Partial<TeamFields>, client?): Promise<TeamOutcome>
export function removeTeam(configId: number, teamId: number, user: User, client?): Promise<NotFound | null>
/** The role the main session takes, or null for none. */
export function setHead(configId: number, user: User, role: string | null, client?): Promise<…>
/** For a merge and an import: stores teams as they are, incomplete ones too. */
export function insertTeams(config: AgentConfig, teams: readonly StoredTeam[], head: string | null, trx): Promise<void>
```

  - Each write locks the configuration, checks the whole team with `teamSchema`, and calls `bumpRevision` only when something changed. The slug comes from the name at creation (`slugOf` and `unusedName`, moved out of `agent-workflows.ts` to `services/slugs.ts`) and never changes.
  - A member taken from another team moves. Refused with 422 and the reason: an agent the configuration does not hold, the lead of another team, the head, an 11th team. `setHead` refuses an agent that is in a team.
  - Routes, beside those of the roles and with the same guards: `POST /agent-configs/:id/teams`, `PATCH` and `DELETE /agent-configs/:id/teams/:teamId` (answers `{ team, impact }`), `PUT /agent-configs/:id/head` with `{ role: string | null }` (answers `{ head, impact }`). 404 while `agentTeamsEnabled` is false.
  - The configuration's detail gets `teams: (StoredTeam & { id; complete: boolean; createdAt; updatedAt })[]` and `head: string | null`. A workflow's `missing` may be of `kind: 'team'`: the team does not exist or is incomplete.
  - `AgentConfigInputs` gets `teams?: Team[]` (complete ones, in id order) and `head?: string`, both keys absent when there is nothing to say or while the flag is off for the configuration's owner; `render` hands them to the catalog.
  - `updateRole` and `removeRole` need no change to their data: the foreign keys follow.

- [ ] **Step 1: Write the failing tests**: create, read back, change and delete a team; `a member moves from its former team`; the lead of another team, the head, an unknown agent and an 11th team are refused; `deleting the lead leaves the team incomplete, marks the step and keeps it out of the files`; `renaming an agent keeps it in its team`; another account's configuration is a 404; both flags off, one at a time, is a 404 and renders no team; `a workflow stored without team is answered with null and the files are not stale`; a generation holds the lead's `## Team`; two members sent at once to two teams end in one.
- [ ] **Step 2: Run** `node ace test functional --files="**/agent-config-teams.spec.ts"`. Expected: FAIL, 404 on every route.
- [ ] **Step 3: Implement**, then regenerate the client registry.
- [ ] **Step 4: Run** Step 2's command, then `node ace test` and `pnpm turbo lint check-types --filter=@coreloom-uml/api`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): teams of agents in the conventions`.

### Task 5: Templates and the assistant

**Files:**
- Modify: `services/workflow-templates.ts`, `services/agent-workflows.ts`, `controllers/agent-config-workflows-controller.ts`, the two serializers' template output, `app/assistant/actions/agent-config-actions.ts`, `app/assistant/constants/assistant.ts`, `tests/functional/agent-configs/workflow-templates.spec.ts`, the assistant's action specs

**Interfaces:**
- Consumes: `createTeam`, `teamsOf`.
- Produces:
  - A template keeps `teams: Team[]`, those its steps name (complete ones), and in `roles` the agents of those teams next to those its steps name. Changing a template drops the teams and agents no step needs any more. `WorkflowTemplateOutput` gets `teams`.
  - Starting from a template with `withRoles`: the missing agents, then the teams. A team whose slug the configuration holds, complete, is used as it is. Otherwise it is created, unless one of its agents is in a team already or is the head: its steps then go to its lead. Without `withRoles`, or with `agent-teams` off, no team is created: a step goes to the held team of that slug, else to its lead when it is held, else to nobody.
  - `POST …/workflows` answers `{ workflow, impact, ledInstead: string[] }`: the names of the teams whose steps went to their lead.
  - The assistant's `remove_role` gets an `impact`: `ActionImpact.IncompleteTeams = 'incompleteTeams'`, the teams that lose their lead or their last member.

- [ ] **Step 1: Write the failing tests**: saving a workflow with a team as a template keeps the team and its three agents; starting from it in an empty configuration gives the same teams; in one where a member is already in another team, the step goes to the lead and `ledInstead` names the team; with the flag off too; starting it twice creates one team; 20 agents still refuses; `remove_role` on a lead says one team becomes incomplete.
- [ ] **Step 2: Run** the two specs. Expected: FAIL.
- [ ] **Step 3: Implement. Step 4: Run** `node ace test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): workflow templates carry their teams`.

### Task 6: Merge, export and import

**Files:**
- Modify: `services/agent-config-merge.ts`, `services/agent-config-writes.ts`, `validators/agent-configs-input.ts` and `-output.ts`, `app/assistant/actions/agent-config-actions.ts` (`choices.teams`), `app/transfers/validators/transfers-input.ts`, `services/export-bundle.ts`, `services/import-bundle.ts`, their specs

**Interfaces:**
- Produces:
  - `MergeSource` gets `teams: StoredTeam[]` and `head: string | null`; `MergeChoices` and `AgentMergeConflictsOutput` get `teams`, a conflict's `description` being the purpose. After the choices, the teams are walked in the sources' order: an agent already taken, or the head, is taken out of the later team, which may become incomplete. The head is the first source's that has one; an agent that is the head is taken out of every team. More than 10 teams is refused like the other limits.
  - In the file, a configuration may hold `teams` and `head`, both optional, `TRANSFER_VERSION` unchanged. An import goes through `insertTeams` after the roles and before the workflows. A team naming an agent the file does not hold, or an agent in two teams, refuses the whole file (422). With `agent-teams` off, they are left out both ways and `skipped.teams` counts them.

- [ ] **Step 1: Write the failing tests**: merging the same team twice gives one; two contents are a conflict, settled by a choice; an agent in two teams stays in the first; the export's round trip keeps teams, an incomplete one and the head; an older file imports; an agent in two teams refuses the file and leaves nothing; the flag off counts them.
- [ ] **Step 2: Run** `node ace test functional --files="**/agent-config-merge.spec.ts" --files="**/transfers.spec.ts"`. Expected: FAIL.
- [ ] **Step 3: Implement. Step 4: Run** `node ace test` and lint and types. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): teams in merges, exports and imports`, with `.changeset/agent-teams-api.md`, and open pull request B on A.

---

## Part C: web

### Task 7: The data

**Files:**
- Create: `apps/web/src/lib/agent-teams.ts` (hooks `useCreateTeam`, `useUpdateTeam`, `useDeleteTeam`, `useSetHead`, as in `agent-workflows.ts`), `apps/web/src/lib/team-chart.ts`, `team-chart.test.ts`
- Modify: `apps/web/src/lib/workflow-graph.ts` and its test

**Interfaces:**
- Produces:
  - `teamChart(config: Pick<AgentConfig, 'roles' | 'teams' | 'head'>, mainSession: string): { agents: AgentGraphNode[]; edges: AgentGraphEdge[]; teams: AgentGraphTeam[] }`: the node `main` on top, a `delegates` edge to each lead and to each agent of no team, one from each lead to its members. The members of a team without a lead hang from `main`.
  - In `workflow-graph.ts`: the editor's step data holds `who` in place of `role`: `NO_CHOICE`, `role:<slug>` or `team:<slug>`; `toEditorGraph` and `fromEditorGraph` convert it.
- [ ] **Step 1: Write the failing tests**: the chart of two teams, a free agent and a head; of an incomplete team; a graph with an agent, a team and nobody comes back equal (`sameGraph`).
- [ ] **Step 2: Run** `pnpm --filter @coreloom-uml/web exec vitest run src/lib`. Expected: FAIL. **Step 3: Implement. Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): the teams' data and their chart`.

### Task 8: The Teams section

**Files:**
- Create: `apps/web/src/agent-configs/agent-config-teams.tsx`, `team-form.tsx`
- Modify: `catalog.ts` (section `teams`, after `roles`), `agent-config-summary.tsx`, `agent-config-generation.tsx` (nothing but a check that a lead's matrix reads right), `agent-config-roles.tsx` (a badge with the agent's team; deleting a lead says its team becomes incomplete), `merge-agent-configs.tsx`, `src/transfers/import-export-section.tsx`, `src/lib/assistant-actions.ts` (`incompleteTeams`), `messages.ts`

**Interfaces:**
- Consumes: Task 7.
- Produces: `TeamForm({ configId, config, team, onDone }: { configId: number; config: AgentConfig; team?: AgentTeam; onDone: (team?: AgentTeam) => void })`, used in a dialog here and in Task 9.

What it shows, behind `useFeature('agent-teams')` and `agent-roles`:
- The chart (`AgentGraph`), then the list: name, purpose, lead, members, way of working, an "Incomplete" badge. Edit and delete on each, deletion through `Popconfirm`. Selecting a lead or a member on the chart opens nothing: it is for reading.
- "Role of the main session": a select of the agents in no team, with "None", saved at once.
- The form: name, purpose, lead (select), members (`MultiSelect`, 5 at most), way of working (two radio cards with one sentence each). An agent of another team shows that team's name; the lead of another team and the head are disabled, with the reason. Under the members: "Will leave the team X" when one moves. With "together" and a lead without the `write` right: a note that the team will hand back a document, not code. One line on cost.
- Fewer than two agents: an empty state that sends to the Agents section.

- [ ] **Step 1: Write the screens**, with every text in `messages.ts` (`en` and `fr`).
- [ ] **Step 2: Run** `pnpm turbo lint check-types build --filter=@coreloom-uml/web`. Expected: PASS.
- [ ] **Step 3: Try it in Chromium** on a local API: create, edit, move a member, delete a lead, set the head; light, dark, 390 px, keyboard only, French and English; axe on the section and the form. Expected: axe finds nothing new.
- [ ] **Step 4: Commit** `feat(web): the organisation chart of a configuration's agents`.

### Task 9: Teams in the workflow editor and the templates

**Files:**
- Create: `apps/web/src/agent-configs/workflow-who-field.tsx`
- Modify: `workflow-kinds.tsx`, `agent-config-workflow-editor.tsx`, `agent-config-workflows.tsx`, `workflow-templates.tsx`, `workflow-template-item.tsx`, `messages.ts`

**Interfaces:**
- `useWorkflowKinds(roles, teams, tools, onNewTeam?)`. The field is `type: 'custom'`: a select in two groups, Agents and Teams, and "New team…" when `onNewTeam` is given and the flag is on. The card's summary is the name of the agent or the team.
- "New team…" opens `TeamForm` in a dialog over the editor. Once saved, the step gets the new team; the drawing's unsaved changes stay, since the editor holds its own copy.
- A template's editor offers `template.roles` and `template.teams`, and no "New team…".
- `missing` of kind `team` shows `t.workflows.missingTeam(slug)`. After a start from a template, `ledInstead` is said in a warning toast. The checkbox "add its agents" says "add its agents and teams" when the template has some.

- [ ] **Step 1: Implement. Step 2: Run** lint, types, unit tests and build of `apps/web`. Expected: PASS.
- [ ] **Step 3: Try it in Chromium**: give a step to a team, create one from the step with unsaved changes on the drawing, save as a template, start from it in another configuration; then `coreloom-uml pull` in a scratch repository and read the files.
- [ ] **Step 4: Commit** `feat(web): give a workflow's step to a team`.

### Task 10: AGENTS.md, whole checks, pull request

- [ ] **Step 1:** Add an "Agent teams" rule to AGENTS.md: where a team lives, its only writer, one team per agent, incomplete teams, nothing enforced for a lead, what opens the `Teams` section and why. Correct what it says of the roles' enforced rights and of the merge.
- [ ] **Step 2: Run** `pnpm lint && pnpm check-types && pnpm test && node scripts/check-agent-files.mjs`. Expected: PASS.
- [ ] **Step 3:** One fresh review of the whole branch, one fix pass.
- [ ] **Step 4:** `.changeset/agent-teams-web.md`, then open pull request C on B.
- [ ] **Step 5: Ask the owner before this one, it uses their subscription:** a team of a lead and two members in a scratch repository, a small task, in Claude Code then in Codex. Expected: the lead starts both members, and the main session gets one report. If Codex's lead cannot, its briefs come back and the main session starts the members. Write the result and the date in the two target templates' comments.

The flag stays off until C is merged and Step 5 is done.
