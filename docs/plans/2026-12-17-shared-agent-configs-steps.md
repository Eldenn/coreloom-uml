# Agent conventions shared by several projects: implementation plan

**Goal:** A project picks existing agent conventions, which can serve any number of projects, each with its own generated files.

**Architecture:** The link moves from `agent_configs.project_id` to `projects.agent_config_id`. The inputs of a render split into a shared part and a project's context; a generation belongs to a configuration and a project. Every reader of "the latest generation" names the project.

**Tech Stack:** AdonisJS 7, Lucid, VineJS, Japa; React 19, TanStack Query/Form, coreloom-ui; citty, Vitest for the CLI.

**Spec:** `docs/plans/2026-12-17-shared-agent-configs.md`

## Global Constraints

- Committed text is in English; `fr` values only in `apps/web/src/messages.ts`. Authorship follows AGENTS.md.
- No new dependency, no feature flag, no change to `packages/catalog`.
- `apps/api/.adonisjs/client/registry/` is regenerated and committed with the routes.
- Locks are taken configuration first, then project, everywhere both are.
- A configuration in one project, or in none, renders the bytes it renders today.
- Executed in order, in one session: the API's output shapes are shared by the web, so the branch builds again at Task 6.

## Review Focus

1. A project unlinked after being generated last: the other project's repository must get its own files (Task 2).
2. Two requests at once, one linking a project and one generating or deleting the conventions: no deadlock, no file for a project not linked (Task 1).
3. An assistant card accepted after another project was linked: it must turn stale, not change a project it did not name (Task 4).
4. An export file written before this change, with the conventions inside the project, and one whose project names a missing `ref` (Task 5).
5. A repository whose manifest was written before its conventions were shared (Task 7).

---

### Task 1: The link, the render per project and the generations

**Files:** Create `apps/api/database/migrations/1736500000000_share-agent-configs-between-projects.ts`, `apps/api/app/agent-configs/services/project-link.ts`, `apps/api/app/agent-configs/controllers/project-agent-config-controller.ts`, `apps/api/tests/functional/agent-configs/shared-agent-configs.spec.ts`. Modify the models `agent-config`, `agent-config-generation`, `project`; `agent-context.ts`, `agent-config-diagrams.ts`, `owned-agent-config.ts`, `agent-generations.ts`, `agent-config-writes.ts`, the serializer, the validators, every controller that answers `impact`, `start/routes.ts`, the project counts.

**Produces:**

```ts
// agent-context.ts
type SharedInputs = Omit<AgentConfigInputs, 'project'>
sharedInputs(config): Promise<SharedInputs>
projectContext(config, project: Project | null): Promise<AgentContextProject> // null: outside any project, as today
neutralContext(config): AgentContextProject // the name, no architecture
// project-link.ts
linkedProjects(config, client?): Promise<Project[]> // by id
setProjectAgentConfig(projectId, agentConfigId: number | null, user, client?):
  Promise<{ projectNotFound: true } | { notFound: true } | { project: Project }>
// owned-agent-config.ts
latestGeneration(config, projectId: number | null): Promise<AgentConfigGeneration | null>
agentConfigImpacts(config): Promise<AgentConfigImpactOutput[]>
  // { project: { id, name } | null, latestGeneration: summary | null, impact: AgentConfigImpact | null }[]
// agent-generations.ts
createGenerations(configId, user, client?): Promise<AgentConfigGeneration[] | null>
```

`AgentConfigOutput.projectId` becomes `projects: { id, name }[]`; answers hold `impacts` instead of `impact`, and `latestGeneration` leaves the detail; a generation's outputs gain `projectId`; a diagram's gains `project: string | null`. `ProjectOutput` keeps `agentConfigCount`.

- [ ] **Step 1: Failing tests** in `shared-agent-configs.spec.ts`: `PUT /projects/:id/agent-config` links, replaces, unlinks, and answers 404 for another account's project or conventions; two linked projects with one architecture each get one generation each, whose AGENTS.md holds its own architecture's title and not the other's; changing an architecture of A makes only A stale, and generating then adds a row for A only; changing a rule makes both stale and adds one for each; generating with nothing stale adds one for each; `AGENT_GENERATIONS_KEPT` counts per project; deleting a project leaves the conventions and removes its generations; deleting the conventions leaves the project; a link and a generation launched together both succeed.
- [ ] **Step 2:** `node ace test functional --files=tests/functional/agent-configs/shared-agent-configs.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** The migration copies both ways (`down` keeps the lowest project id and deletes the other projects' generations). Run it, roll it back, run it again on a database holding a shared configuration.
- [ ] **Step 4:** Adapt the existing specs of `agent-configs`; run the folder. Expected: PASS. **Step 5: Commit.**

### Task 2: Who reads the latest generation

**Files:** Modify `agent-config-generations-controller.ts`, `agent-tool-launch-controller.ts`, `mcp-server.ts`, their validators. Tests: `shared-agent-configs.spec.ts`, `agent-config-tools.spec.ts`, `mcp.spec.ts`.

**Produces:** `soleGeneration(config): Promise<{ generation: AgentConfigGeneration | null } | { several: { id, name }[] }>` in `owned-agent-config.ts`, used by the route and MCP. The 409 body is `{ error: { message, reason: 'project_required', projects } }`, its message naming `coreloom-uml pull --project <id>`. `GET …/generations` takes an optional `projectId`.

- [ ] **Step 1: Failing tests:** with A and B linked, B generated last, then unlinked, the configuration's latest is A's; with none linked, 404 unless one was made outside any project; with both, 409; the project's route answers its own; the launch answers 404 for a generation of an unlinked project and 200 for a linked one; MCP `list_agent_conventions` answers `projects`, `get_agent_conventions` by `configId` fails naming them when several.
- [ ] **Step 2:** Run: FAIL. **Step 3: Implement. Step 4:** Run: PASS. **Step 5: Commit.**

### Task 3: Convention tests without a project

**Files:** Modify `app/jobs/run-convention-eval_job.ts`; its spec.

- [ ] **Step 1: Failing test:** the files under test of a configuration in a project hold neither its architecture's title nor that of one outside any project. **Step 2:** FAIL. **Step 3:** render `sharedInputs` with `neutralContext`. **Step 4:** PASS. **Step 5: Commit.**

### Task 4: The assistant

**Files:** Modify `agent-config-actions.ts`, `project-actions.ts`, `convention-test-actions.ts` if it names the project, `constants/assistant.ts` (impact `projects`), the registry if the helper lives there; tests in `agent-config-actions.spec.ts` and `actions.spec.ts`.

**Produces:** the action `set_project_agent_config` `{ projectId, agentConfigId: number | null }`; `sharedWrite(action)`, which wraps every write on one configuration: it names the projects on the card when there are several, and makes the card stale when that list changed.

- [ ] **Step 1: Failing tests:** the new action links, its `before` is the name held, and it fails `not_found` for another account's; `add_rule` on shared conventions names both projects, and accepting it after a third was linked answers 409 `changed`; on conventions of one project the card is as today; `update_agent_config` refuses `projectId`; `delete_agent_config` counts its projects and `delete_project` no conventions; `generate_files` counts the generations dropped project by project.
- [ ] **Step 2:** FAIL. **Step 3: Implement. Step 4:** PASS. **Step 5: Commit.**

### Task 5: Export and import

**Files:** Modify `transfers-input.ts`, `export-bundle.ts`, `import-bundle.ts`; `transfers.spec.ts`.

`agentConfigBundle` gains an optional `ref`; a project's `agentConfig` becomes optional and `agentConfigRef` is added.

- [ ] **Step 1: Failing tests:** two projects sharing conventions export them once and import as two projects sharing one; exporting one project brings them; a file with `agentConfig` inside the project still imports; an unknown or repeated `ref` refuses the file and leaves nothing.
- [ ] **Step 2:** FAIL. **Step 3: Implement. Step 4:** PASS, with the whole API suite. **Step 5: Commit.**

### Task 6: The web

**Files:** Create `apps/web/src/agent-configs/project-agent-config.tsx` (the project's tab: pick, create, change, remove), `agent-config-projects.tsx` (the projects of a configuration on its page), `apps/web/src/lib/agent-config-projects.ts` and its `.test.ts`. Modify `lib/agent-configs.ts`, the summary, tab, generation, list, setup, the two routes, the assistant's cards, the transfers section, `messages.ts`.

**Produces:** `impactFor(impacts, projectId: number | undefined)` and `pickable(configs, currentId)`, pure, tested.

- [ ] **Step 1: Failing unit tests** of the pure functions, and of the import picker keeping the conventions a picked project names. **Step 2:** FAIL.
- [ ] **Step 3: Implement** the spec's screens with the installed coreloom-ui components; every text in `en` and `fr`.
- [ ] **Step 4:** `pnpm --filter @coreloom-uml/web lint check-types test`, then drive the app in a browser: link, change a rule, regenerate both, remove. **Step 5: Commit.**

### Task 7: The CLI

**Files:** Modify `manifest.ts`, `api.ts`, `pull.ts`, `init.ts`, `instance.ts`, `status.ts`, `map-push.ts`, `check-conformance.ts`, and their tests.

**Produces:** `Source = { configId: number; projectId?: number } | { projectId: number }`; a source with a `projectId` is asked by project.

- [ ] **Step 1: Failing tests:** a pull writes both ids; the next one asks by project and follows a switch of conventions; `status` too; a manifest without a project whose conventions are shared asks in a terminal and stops with the command otherwise; `init` lists a shared configuration once per project; `mcp run` keeps working; `map push` uses the manifest's project.
- [ ] **Step 2:** FAIL. **Step 3: Implement. Step 4:** PASS. **Step 5: Commit.**

### Task 8: Documentation and the whole check

- [ ] `AGENTS.md`, `docs/features.md`, the CLI's README, two changesets (API with web, minor; CLI, minor).
- [ ] `pnpm lint && pnpm check-types && pnpm test`, then a fresh review of the whole branch, and its findings fixed. **Commit.**
