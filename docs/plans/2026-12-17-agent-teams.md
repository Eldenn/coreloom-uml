# Agent teams: the organisation chart of a configuration's agents — design (2026-12-17)

Status: approved by the owner on 2026-12-17, corrected the same day after five reviews of the plan.
Plan: `2026-12-17-agent-teams-steps.md`.
Builds on `2026-12-16-agent-workflows.md`, merged with #295 to #298.

## Goal

The owner describes, in a configuration of agent conventions, how its agents are organised: teams,
each with a lead and members, and above them all the main session, the first model called. A
workflow's step can then be given to a whole team instead of one agent.

**Why** (the owner's words, summarized): several agents should be able to work together on one step
of a workflow; that calls for the structure of the teams working in the configuration; and it is an
organisation chart, with the first model called in charge of every team.

**Exit criterion.** The owner creates the team "Development" (lead: Architect; members: Backend
developer, Frontend developer, Reviewer), sees it on the chart under the main session, gives it the
"Code" step of a workflow, generates and runs `pull`. In Claude Code, "work on ticket 42" reaches
that step, the main session starts the Architect, the Architect starts its members, and the main
session gets one report back.

### Not goals

- No team inside a team. The chart has three levels: main session, leads, members.
- No parallel steps: one step of a workflow is current at a time, whoever works on it.
- Coreloom UML still runs no agent, and nothing forces an agent to respect the chart.
- Claude Code's own "agent teams" (experimental) are not used: only the main session can manage
  one, so a lead could not have members.
- The ready-made workflow templates keep one agent per step.
- No assistant action that creates or edits a team.

### What would make it a failure

- A lead that the tool does not let start its members, with nothing said about it.
- Members that overwrite each other's files.
- A subagent that reads AGENTS.md, takes itself for the main session and starts every team again.
- A screen that still calls a right "enforced" when the lead can get around it through a member.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A. Each lead starts its members (picked by the owner)** | The main session starts the lead, the lead starts its members and reports once | The chart as drawn; the main session stays light. Needs a tool that lets an agent start others, so a fallback is written for the rest |
| B. The main session starts everyone | It starts the lead and the members, and passes their answers around | Works wherever a tool has agents; the main session fills up and the lead leads nothing |

## What the tools allow

Read on 2026-12-17.

| Tool | Can an agent start others? | Source |
|---|---|---|
| Claude Code | Yes, three layers below the main conversation by default. The agent needs `Agent` in its `tools`; in a subagent's file, a list of allowed agents (`Agent(a, b)`) is ignored | code.claude.com, "Let subagents spawn their own subagents" |
| Codex | Probably: the 0.167.2 binary tells its models that a spawned agent can spawn its own, and its documentation does not say so. To confirm in a real session | the 0.167.2 binary |
| Cursor | Yes, two layers | cursor.com/docs/subagents, to read again: the address now leads to another product's page |
| Gemini CLI | No | geminicli.com/docs/core/subagents |

In Claude Code, a subagent started from an interactive session runs in the background: its report comes
in a later turn, and the main session's turn ends meanwhile. No subagent can ask the person.

We only render launchable agent files for Claude Code and Codex. The others get the generic
`.agents/roles/*.md` files when that target is chosen, and the fallback below.

### The trial by hand (2026-12-17)

Claude Code 2.1.349, Sonnet 5.5, a lead and two members, a small task given through a workflow:

| Case | What happened |
|---|---|
| `claude -p`, parallel, first text | The lead did everything itself, finding the task small: the text let it. Corrected |
| `claude -p`, parallel, corrected | The lead started both members in one message, waited, ran the checks, reported once |
| `claude -p`, together | Advice, then the lead writes, then a review by both, once the order was a numbered list |
| `claude --agent` with a read-only main role | It wrote nothing; the members, who may write, did |
| Interactive, parallel | The same, in the background. The Stop hook ran a first time while the lead was still working and no file was written |

Nobody started itself, a second lead or the workflow again. Codex is still to try: it needs a login.

## A team

| Field | Rule |
|---|---|
| Name | 1 to 100 characters. Gives the slug, unique in the configuration and kept when the name changes |
| Purpose | One line, 300 characters at most: what work to hand it |
| Lead | One agent of the configuration |
| Members | 1 to 5 other agents of the configuration |
| Way of working | `together` or `parallel` |

- **An agent is in one team at most.** An agent in no team is still fine: the main session starts it
  directly, as today.
- **The main session may take one agent's role** (the ready-made CEO, for example), which is then in
  no team. Without one, it is simply "Main session".
- At most 10 teams per configuration.
- Deleting an agent takes it out of its team. A team left without a lead or without a member is
  **incomplete**: kept, shown as such, left out of the files.

### The two ways of working

- **Together.** The lead asks each member the task needs for advice in its field, produces the result
  itself, then has it reviewed by them, twice at most. A disagreement still open goes in its report.
- **In parallel.** The lead splits the task into parts that touch different files, gives one to each
  member the task needs, waits for all of them, puts the results together and checks the whole. Two
  parts that need the same file are done one after the other. Members share one working folder: each
  changes only the files its brief names, leaves alone a check that fails on somebody else's file, and
  does not commit unless told to.

In both, the lead starts only its own members, gives each a brief that stands on its own, and starts
no member the task does not need. A member starts nobody, and its questions go back to the lead.

"Together" with a lead that cannot write files gives a document, not code. The form says so, without
refusing it.

## In a workflow

A step gets `team` next to `role`: the slug of a team, or null. It names an agent, a team or nobody,
never both an agent and a team (the schema refuses it). A step stored before teams existed reads as
`team: null`.

A team that was deleted or is incomplete is answered in `missing`, like a deleted agent: marked on
the step and left out of the files, and the step then goes to nobody in particular.

## What is rendered

Nothing changes in the files of a configuration without a complete team and without a role for the
main session: same bytes as before.

### AGENTS.md: a `Teams` section

Written by the renderer only, right after `Workflow`:

> This section is for the main session, the one the person talks to. Skip it if another agent started
> you, or if you were started as one of this project's agents (other than `ceo`): follow that agent's
> file instead.
>
> You are in charge of every team below. Read `.claude/agents/ceo.md` first and act as it says.
>
> Then how to hand work to a team, what to do when its lead hands back briefs or a question, and what
> to do when the tool cannot start agents. Then one line per team.

The exact text is in the plan (Task 2). It is the only place that says how a team is called, so that a
workflow's step, the lead's file and this section cannot disagree. The `Workflow` section also opens by
saying it is for the main session, as soon as there is a team: a lead can start agents, so it could
otherwise start the workflow again.

A configuration none of whose tools gets agent files (Cursor alone, for example) gets no `Teams`
section: there is no agent to start. The screen says so.

### The agents' files

- **A lead** gets a `## Team` section: do only the task given, start no workflow and never itself; its
  members; the team's way of working; wait for every result; a question that blocks goes first in the
  report; and what to hand back, once, when it cannot start an agent.
- **A member** gets a short one: its team, its lead, that it starts nobody, and that its result and its
  questions go back to the agent that started it.
- **Claude Code**: `Agent` is added to the `tools` of a lead and of the main session's role, and of
  nobody else. The latter gets `Skill` too, to open the workflows.
- **Codex**: an agent inherits the sandbox of the session that started it. So the command that starts a
  session as a lead uses the widest sandbox its team needs, and as the main session's role the widest
  one any agent needs.

**Rights.** Claude Code refuses by itself what is not in an agent's `tools`. With `Agent`, a lead can
have the work done by another agent, and the list of agents it may start is ignored in a subagent.
So none of a lead's rights, nor of the main session's role, is called "enforced" any more: they
become instructions, in the matrix and on the screen. Members keep theirs.

### The workflow's skill

A step given to a team reads:

> Team: **Development**, led by **Architect**. Hand this step to it as the `Teams` section of AGENTS.md
> says: the `architect` agent gets this step's instruction and what the earlier steps produced, and does
> this step only.

## The screens

- **A "Teams" section** in the configuration, next to its agents: coreloom-ui's `AgentGraph` (main
  session on top, a frame per team, agents without a team beside them) and the list of teams, which
  is also the way in from a phone or a screen reader. `AgentGraph` is for reading, not for dragging:
  a team is edited in a form (name, purpose, lead, members, way of working).
- **The form** shows the team an agent is already in. Choosing a member of another team moves it here
  after saying so; the lead of another team cannot be chosen until that team has another lead.
- **The main session** has its own setting: the role it takes, or none.
- **A workflow's step**: the "Agent" field becomes "Who does it", with the agents and the teams in two
  groups, and a "New team…" button under it, which opens the same form without leaving the drawing. When
  no team can be made yet, the button is disabled and says what is missing.
- Where a team is created or given a step, one line says it uses several times the tokens of one
  agent. Where an agent becomes a lead or the main session's role, one line says that its limits become
  instructions.

## Templates, merge, export

- **The owner's workflow templates** carry the teams their steps name, with those teams' agents.
  Starting from one with "add its agents" adds the missing agents, then the teams. A team whose slug
  is already there is used as it is, incomplete or not. When one of its agents is already in another team, the template's
  team is not created and the step goes to its lead; the answer says which.
- **Merging** treats teams like agents: same slug and same content is one team, a different content
  is a conflict the owner settles. An agent that two kept teams name stays in the first one, in the
  order of the sources. The main session's role is the first one found. The answer names the
  teams that lost an agent.
- **Export and import** carry the teams and the main session's role. An older file reads as having
  none, and they are left out and counted while the flag is off.

## Where it goes in the code

| Place | What |
|---|---|
| `packages/catalog/src/teams/team.ts` | `Team`, `teamSchema`, `TEAM_LIMITS`, whether a set of teams and a head hold together |
| `packages/catalog/src/workflows/` | `team` on a step, `missing` of kind `team` |
| `packages/catalog/src/render/` | `team.ts` (the `Teams` section and the two `## Team` texts), the step's line in `workflow.ts`, `team` given to each target's role template. `CATALOG_VERSION` goes up |
| `apps/api/database` | `agent_config_teams` (configuration, slug, name, purpose, mode, `lead_role_id`); `agent_config_roles.team_id`; `agent_configs.head_role_id`; `workflow_templates.teams`. Every reference to an agent or a team is a foreign key set to null on deletion, so an agent is in one team by construction and renaming it breaks nothing |
| `apps/api/app/agent-configs/services/agent-teams.ts` | The only writer of teams and of the main session's role, in one transaction with the configuration locked, with a `bumpRevision` |
| Routes | `POST`, `PATCH`, `DELETE /agent-configs/:id/teams…`, `PUT /agent-configs/:id/head`; teams and head in the configuration's answer |
| `apps/web/src/agent-configs/` | The section, the form, the step's field; `agent-graph` installed from coreloom-ui |
| Flag | `agent-teams`, off by default, needing `agent-roles`. Off: routes answer 404 and nothing of the teams is rendered |

## In what order

0. **Before anything**: a trial by hand of a lead and two members in Claude Code and Codex, with the
   owner's agreement; and two fixes of what is generated today, which teams would make worse (the Stop
   hook runs the checks while subagents still work; an agent that writes and runs the checks cannot
   edit in Claude Code's default mode).
1. **Catalog**: teams, the step's `team`, rendering, snapshots.
2. **API**: tables, routes, generations, templates, merge, export.
3. **Web**: the section and its chart, then the step's field and the templates.

One pull request each, stacked, the fixes of step 0 in one of their own. The flag stays off until the third is merged.

## How it is checked

- Pure tests in the catalog: a configuration without teams renders the same bytes; every combination
  of way of working and target; the main session's paragraph; rights of leads and members.
- `test:e2e` of the catalog: Claude Code and Codex load the files of a lead and of a member.
- API tests: one team per agent, moving a member, an incomplete team, deletion of an agent, two
  accounts, the flag off, the export's round trip.
- In the browser: light, dark, phone, keyboard, French and English, axe.
- **With real agents, twice, with the owner's agreement since it uses their subscription**: by hand
  before the first line of code, then on generated files before the flag is turned on.

## Calls made without the owner, to correct if wrong

- Five members at most beside the lead, ten teams at most.
- One team per agent. To have the same profile in two teams, add the agent twice under two names.
- The way of working belongs to the team, not to the step.
- Two review rounds at most when a team works together.
- A lead and the main session's role lose "enforced" in Claude Code.
- A separate flag, `agent-teams`.
