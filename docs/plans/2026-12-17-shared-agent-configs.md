# Agent conventions shared by several projects — design (2026-12-17)

Status: approved by the owner on 2026-12-17.
Plan: `2026-12-17-shared-agent-configs-steps.md`.

## Goal

On a project, the owner picks agent conventions that already exist instead of creating new ones, and
the same conventions can serve any number of projects.

**Why** (the owner's words, summarized): the same way of working applies to several projects, and
they do not want to create it N times.

**Exit criterion.** The owner opens project B, which has no conventions, picks "My method", already
used by project A, and generates. Each repository pulls its own files: the same rules, agents and
workflows, with its own project's architecture. The owner then changes one rule: both projects say
their files need regenerating, and one click regenerates both.

### Not goals

- No variation per project: a project follows the shared conventions as they are. One that must
  differ gets conventions of its own.
- Still at most one configuration per project.
- No sharing between accounts.

### What would make it a failure

- A repository receives the architecture of another project.
- Deleting a project deletes conventions another project uses.
- The owner changes a rule for one project without seeing that it changes others.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A. Shared source, files per project (picked by the owner)** | One configuration, one generation per linked project | Each AGENTS.md keeps its project's architecture and decisions; generations, the CLI and MCP must know the project |
| B. The same files everywhere | One generation, nothing of the project in it once shared | Much less work, but agents lose the architecture, the decisions and the dependency rules, and linking a second project impoverishes the first |

Copying a configuration into each project was ruled out: it is the N configurations the owner does
not want. For the link, a pivot table was ruled out: a project has at most one configuration, which a
column on `projects` says by itself.

## What is shared, what is not

| Shared by every linked project | Per project |
|---|---|
| Name, targets, notes, ready-made and own rules, roles, teams, workflows, skills held | Project name and description, architectures, requirements, decisions, model |
| Tools, and the saved values of their variables | Generations, and whether they are up to date |
| Convention tests | |

Two consequences to show in the interface, where the owner links a second project: notes and own
rules that speak of one project are written in the files of all, and so is a tool's saved value (a
database URL, for example) handed to every linked repository.

## Data

- `projects.agent_config_id`: nullable, indexed, references `agent_configs`, `ON DELETE SET NULL`.
  Both rows belong to the same account, checked by the one service that writes the link.
- `agent_configs.project_id` is dropped, after its values are copied.
- `agent_config_generations.project_id`: nullable, references `projects`, `ON DELETE CASCADE`; null
  for files rendered outside any project. Existing rows take their configuration's project.
  One made before its configuration was moved is mislabelled: the staleness check compares the
  rendered files and reports it.
- Rolling back keeps, for a shared configuration, its project with the lowest id, and deletes the
  generations of the other projects: the older code would serve the newest one to any repository.

## Behaviour

**Linking.** `PUT /projects/:id/agent-config` with `{ agentConfigId: number | null }` picks,
replaces or removes the project's conventions; 404 when either is not the caller's. It is the only
way to change a link, so `PATCH /agent-configs/:id` loses `projectId`. `POST /agent-configs` keeps
its optional `projectId` (409 when that project already has conventions). A link changes nothing
shared, so it does not raise the revision. Generations made before a project was unlinked are kept
and are found again if it is linked again.

**Rendering.** The shared part of the inputs is read once, then joined to each project's context. A
configuration without a project renders as today, from the architectures outside any project.

**Impact.** Wherever the API answers `impact`, it answers `impacts`: one entry per linked project
(one with `projectId: null` when there is none), each with what `impact` holds today, null before
that project's first generation. The configuration's detail lists its projects with their latest
generation. A change to a rule makes every project stale; a change to an architecture only its own.

**Generating.** One action writes, in one transaction, a generation for each linked project that has
none or is stale; when none is, for all of them, as regenerating does today. So a change to project
A's architecture does not make project B's repository look out of date. The newest
`AGENT_GENERATIONS_KEPT` are kept per project. The route answers the generations it made.

**Reading the latest generation.**

| Asked by | Answer |
|---|---|
| `GET /projects/:id/agent-config/generations/latest` | That project's, of the conventions it has now |
| `GET /agent-configs/:id/generations/latest`, one project | The newest of that project |
| The same, no project | The newest made outside any project |
| The same, several projects | 409, naming the projects and `pull --project <id>`: never a guess |

Never the newest of the configuration whatever its project: after an unlink, that could be another
project's. So a configuration just linked, or just taken out of its last project, answers 404 until
its files are generated again. MCP and the assistant read through the same function.

A generation's answer carries its `projectId`. The list of generations can be filtered by project.

**Deleting.** A project's deletion takes its generations and leaves the conventions, even when no
other project uses them. Deleting conventions leaves the projects without any; the confirmation
names those projects.

**Rules proposed from diagrams.** The diagrams offered are those of every linked project, each shown
with its project. A rule accepted from them applies to all.

**Tool values.** The launch route (`mcp run`) refuses, with a 404, a generation made for a project
the configuration is no longer linked to. Removing conventions from a project therefore cuts its
repository off from the saved values at once.

**Convention tests.** The files under test are always rendered without any project's context: the
configuration's name, and no architecture at all (not the owner's architectures outside any project,
which rendering without a project reads today). The test is about the shared rules, and linking or
unlinking a project then never moves the trend. Existing configurations in a project see their
tested files change once, at this release.

**Merging.** The result still stands outside any project, and the sources keep their links.

## Command line

- The manifest records `projectId` next to `configId` when the generation has one. With a
  `projectId`, `pull` and `status` ask by project, so a repository follows its project when the owner
  switches its conventions. `mcp run` still uses `configId` and the generation.
- `init` lists each project with its conventions, then the conventions without a project.
- A manifest written before this, whose conventions are now shared, gets the 409 above: in a
  terminal `pull` asks which project, otherwise it stops with the command to run. CLIs already
  published stop on the API's message, and a pull by project works with them. After such a pull
  their manifest drops the project, so the owner updates the CLI.

## Coding agents and the assistant

- MCP: `list_agent_conventions` answers each configuration's projects; `get_agent_conventions` by
  `configId` is a tool error naming the projects when there are several.
- Assistant: a new action, `set_project_agent_config`, picks, replaces or removes a project's
  conventions (its card shows what the project had before). `update_agent_config` loses `projectId`.
  `generate_files` names the projects it renders for, `delete_agent_config` counts the projects left
  without conventions, and `delete_project` no longer counts conventions as deleted.
- Every card that changes shared conventions (rules, ready-made rules, skills, roles, name, notes,
  targets) names the projects it applies to when there are several, and becomes stale when that list
  changes before it is accepted. One shared helper does it, not each action.
- `list_agent_configs` and `read_agent_config` answer the projects, the latter with each one's
  newest generation.

## Export and import

Each configuration is written once, in the file's `agentConfigs`, with a `ref`; a project names its
own by `agentConfigRef`. Exporting a project brings its conventions along, and so does picking it in
an import. A `ref` that names nothing in the file refuses it. Files exported before, with the
conventions inside the project, are still read, so the version stays 1.

## Screens

A project without conventions:

```
Agent conventions
  ( Use existing conventions )  ( Create new ones )

  Conventions   [ My method · used by Project A        v ]
                Their rules, notes and tool values are shared with Project A.
                                                  [ Use ]
```

A project with conventions shows them as today, plus a line above them:

```
  My method · shared with Project A, Project C      [ Change ] [ Remove from this project ]
  Changes here apply to 3 projects.
  Files of this project: need regenerating          [ Regenerate 3 projects ]
```

The configuration's own page lists every project with the state of its files, opens each one's
generations, and can add a project that has no conventions yet or remove one. The list of
conventions shows every project of each. Regenerating from a project opens that project's
generation. "Needs regenerating" on a project is about that project's files only.

## Left to the builder

Wording and layout, the split into pull requests, how the render reads its data efficiently, and
the names of new functions. `AGENTS.md`, `docs/features.md` and the changesets are updated with the
code. Tests cover at least: two projects each getting their own architecture, the staleness rules,
the 409, the latest generation after an unlink, the launch refused
after an unlink, the deletion of a project, the migration both ways, the export round trip with a shared
configuration and an older file, and the manifest written and read by the CLI.
