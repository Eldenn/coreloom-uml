<div align="center">

<img src="apps/web/public/favicon.svg" alt="" width="72" height="72" />

# Coreloom UML

**Design your software in UML, keep the decisions behind it, and hand both to your coding agents.**

[![CI](https://github.com/Eldenn/coreloom-uml/actions/workflows/ci.yml/badge.svg)](https://github.com/Eldenn/coreloom-uml/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/tag/Eldenn/coreloom-uml?label=release)](https://github.com/Eldenn/coreloom-uml/releases)
[![npm: @coreloom-uml/cli](https://img.shields.io/npm/v/@coreloom-uml/cli?label=%40coreloom-uml%2Fcli)](https://www.npmjs.com/package/@coreloom-uml/cli)
[![License: MIT](https://img.shields.io/github/license/Eldenn/coreloom-uml)](LICENSE)

[Features](#features) · [Quick start](#quick-start) · [CLI](#the-cli) · [Documentation](#documentation) · [Contributing](#contributing)

<br />

<img src="docs/screenshots/diagram-c4.png" alt="A C4 context diagram of an online bookshop, open in the Coreloom UML editor" width="900" />

</div>

## What is Coreloom UML?

Coreloom UML is a self-hosted, open source tool for software and system design. Work is organised
in **projects**, and a project holds the design of one system:

- its **architectures**, each a set of UML and C4 diagrams written as text and drawn live;
- the **requirements and decisions** that explain why the architecture is what it is;
- the **agent conventions** your coding assistants work by, rendered into an `AGENTS.md` and the
  settings files of each tool;
- **maps of its code**, to check that the diagrams and the repository still say the same thing.

The diagrams are not left to go stale next to the code. Coding agents read them over MCP, the
generated `AGENTS.md` carries the requirements and the accepted decisions, and a CI check fails
when the code contradicts a diagram.

Every model call uses **your own provider** (an API key or a subscription), never one the server
picks, and the core of the app (diagrams, sharing, conventions, milestones) works without any
model at all.

## Features

### Diagrams as text, drawn live

Write a view as **Mermaid, PlantUML or JSON**, or edit it on the canvas: both stay in step. An
architecture holds as many views as it needs, among C4, class, sequence, state,
entity-relationship, use case, activity, component, package and deployment diagrams.

<img src="docs/screenshots/editor-sequence.png" alt="A checkout sequence diagram, with its Mermaid text above the drawing" width="900" />

- **Autosave with a version check**, so two tabs never overwrite each other silently.
- **Milestones**: named, immutable states of all the views of an architecture, compared part by
  part and restored in one click.
- **Sharing**: private by default, public with a link, or protected by a link and an access code.
- **Export and import** of the account's design work as one JSON file, with its links to code, agent
  conventions and workflow templates.

### Requirements and decisions

A project records what its architecture has to hold (one checkable sentence, `must` or `should`,
an optional measure) and the decisions taken to hold it, with the options that were weighed. A
decision names the requirements it serves and the diagrams, or the parts of diagrams, it shapes.

<img src="docs/screenshots/design.png" alt="The Design tab of a project: its requirements, one per line, with their filters" width="900" />

A **design review** says what the records say against themselves, with no model: a `must`
requirement that no accepted decision serves, a decision that names a part its view no longer has.
On request, your own model also reads the views against the requirements and decisions.

### Agent conventions

Pick the rules you work by from ready-made rule packs (engineering practices, TypeScript, React,
back end, databases, security, Git, AI agents and more), add your own, and Coreloom UML renders
them into the files your coding tools read. The rendering is deterministic: no model is involved,
and the same rules always give the same bytes.

<img src="docs/screenshots/agent-conventions.png" alt="The rules held by the agent conventions of a project, grouped by section" width="900" />

A generation holds an `AGENTS.md`, a pointer file for the tools that do not read it natively,
and, where a tool can enforce a rule by itself, its settings file. Claude Code, Cursor, GitHub
Copilot, Gemini CLI and Codex are supported. It also renders the gates that hold whatever the
tool: Git hooks, a GitHub Actions workflow, a sandboxed development container and, from your
package diagrams, a dependency-cruiser configuration that refuses the dependencies no arrow draws.

<img src="docs/screenshots/generated-files.png" alt="The files of a generation: AGENTS.md, CLAUDE.md, settings and Git hooks" width="900" />

Conventions can also carry **roles** (a mission, the folders it works in, its rights), **tools**
(MCP servers and HTTP APIs, whose secrets never reach a file, and the GitHub CLI, signed in to one
repository in your name) and **skills**, and can be **tested**:
a coding agent does small tasks in a sandbox with and without your conventions, and each attempt
is graded.

### A catalog of agent skills, reviewed before use

Third-party Agent Skills (`SKILL.md` folders) are catalogued every week from
[skills.sh](https://skills.sh), [Smithery](https://smithery.ai/skills) and the GitHub repositories
the administrator trusts, with their installs, licence and security audits. A skill is only ever
installed from a copy that was scanned (NVIDIA's
[SkillSpector](https://github.com/NVIDIA/SkillSpector), static analysis) and approved by the
administrator.

<img src="docs/screenshots/skills.png" alt="The Skills screen: key figures, trends and the ranked catalog" width="900" />

### Diagrams checked against the code

A **code map** is the structure of a repository at one commit: files, symbols and the links
between them, never source code. Send one from your machine or CI with the CLI, or let the server
map a GitHub repository in a sandbox (private repositories through a GitHub App, which can also
follow every push).

- A **deterministic match** says where the code contradicts a diagram and where a diagram is
  behind the code, and lists the processes no diagram documents.
- `coreloom-uml check --conformance` fails a CI run on those findings, with no model call.
- Your model can **propose the diagrams worth drawing** from a map, draw one on request, and
  **review** the diagrams against the code.

### An assistant that uses your model

One assistant for the whole workspace, answered by your own provider: Anthropic, OpenAI, Mistral,
Ollama, any OpenAI-compatible server you allow, or a ChatGPT or Claude subscription.

- It **draws and changes views**, shown as diffs you accept, reject or undo.
- It **proposes actions** on your projects, architectures, conventions and design records. Each
  one waits for you to accept it, and a deletion says what goes with it.
- It reads the **files** you attach, the **GitHub repository** a project follows (in a sandbox cut
  off from the network) and, when the administrator set a search service, the **web**.

### For coding agents: MCP server and CLI

- An **MCP server** (`/mcp`, Streamable HTTP) lets a coding agent list your projects, read a
  diagram as Mermaid, PlantUML or JSON, read the requirements and decisions, ask how the diagrams
  match the code, and propose a decision for you to review.
- The **CLI** writes the generated files into a repository and sends code maps: see
  [below](#the-cli).

### Feature flags

Everything beyond the core is behind a flag, off by default, which the administrator turns on
from the **Feature flags** screen (for everyone, a share of accounts, or named accounts).

| Flag | What it turns on |
| --- | --- |
| `diagram-assistant`, `assistant-actions`, `assistant-repository` | The assistant, its actions on your work, its reading of a repository |
| `design-records` | Requirements, decisions and the design review |
| `code-maps` | Code maps, conformance and reviews |
| `mcp-server` | The MCP endpoint |
| `agent-roles`, `agent-teams`, `agent-tools`, `convention-evals` | Roles, teams, tools and tests of agent conventions |
| `agent-github` | Coding agents acting on GitHub in the owner's name (with `agent-tools`) |
| `web-research`, `web-search`, `tech-watch` | Conventions from web pages, web search, the Watch page |
| `llm-subscription-chatgpt`, `llm-subscription-claude` | Signing in with a subscription instead of an API key |
| `computed-skill-affinities` | Skill suggestions from computed affinities |

## Quick start

You need **Node.js 26+**, **pnpm 11+** (`corepack enable`, or `mise install`) and **Docker** with
Docker Compose.

```bash
git clone https://github.com/Eldenn/coreloom-uml.git
cd coreloom-uml

# 1. Install
corepack enable
pnpm install

# 2. Environment
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
# Set a real APP_KEY in apps/api/.env:
#   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"

# 3. PostgreSQL, Redis, Mailpit and RustFS
docker compose --env-file apps/api/.env -f infra/docker-compose.yml up -d

# 4. Database and the default account (DEFAULT_ACCOUNT_* in apps/api/.env)
pnpm --filter @coreloom-uml/api migration:run
pnpm --filter @coreloom-uml/api exec node ace account:ensure-default

# 5. API and web app
pnpm dev

# 6. In another terminal: the job worker (email, imports, weekly catalog reads)
pnpm --filter @coreloom-uml/api queue:work
```

Open **http://localhost:5173** and sign in with the default account of `apps/api/.env`. That
account is the instance's administrator; self-registration stays closed unless
`REGISTRATION_ENABLED=true`.

To use Coreloom UML rather than work on it, install it from
[Coreloom Hub](https://github.com/Eldenn/coreloom-hub): see [`hub/`](hub/README.md).

To sign in with [Coreloom Auth](https://github.com/Eldenn/coreloom-auth) instead, run it beside this
app, copy the three `OIDC_*` values it prints to `apps/api/.env`, and set `SESSION_DRIVER=redis` and
`API_URL=http://localhost:3333`.

| Service | Address |
| --- | --- |
| Web app | http://localhost:5173 |
| API | http://localhost:3333 |
| Mailpit (every outgoing email) | http://localhost:8025 |
| RustFS console (`S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` of `apps/api/.env`) | http://localhost:9001/rustfs/console/ |
| bull-board (job queues) | http://localhost:8082 |

### Optional services

Some features need more than the base stack:

| For | Start |
| --- | --- |
| Code maps from GitHub, the assistant's repository tools, web research, convention tests | [E2B](https://github.com/e2b-dev/E2B) sandboxes: E2B Cloud with `E2B_API_KEY`, or the self-hosted install of [`infra/e2b/`](infra/e2b/) (Linux with KVM) |
| Scanning skill copies | `docker compose --env-file apps/api/.env -f infra/docker-compose.yml --profile skills up -d skill-scanner` ([notes](infra/skill-scanner/README.md)) |
| Tagging skills | `docker compose --env-file apps/api/.env -f infra/docker-compose.yml --profile skills up -d skill-tagger` ([notes](infra/skill-tagger/README.md)) |
| Convention tests | `docker compose --env-file apps/api/.env -f infra/docker-compose.yml --profile evals up -d convention-evals` ([notes](infra/evals/README.md)) |

`pnpm dev:all` starts all of it at once (the E2B install, the Docker services and workers, the
migrations, then the API, the web app and the job worker). It needs the `E2B_*` values in
`apps/api/.env`, and `infra/e2b/.env`, which is not committed ([how to fetch it](docs/features.md)).

`pnpm dev` first runs `node ace assistant:setup`: it schedules the periodic jobs and builds the
sandbox templates the E2B install does not hold yet. A template's name carries the extractor's
hash, so the first start after a change to `packages/code-extract` (or to graphify's version)
waits for its build; without `E2B_API_KEY` it only warns.

### Common scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Run the API and the web app in development mode |
| `pnpm dev:all` | Run the whole app, sandboxes and workers included |
| `pnpm devcontainer` | Start the sandboxed dev container and open a shell in it (needs Docker and the [Dev Container CLI](https://github.com/devcontainers/cli); run it from the main clone, since Git does not work in a mounted worktree) |
| `pnpm build` | Build every workspace (cached by Turborepo) |
| `pnpm lint` | Lint the repository (Biome for `apps/api`, ESLint + Prettier for `apps/web`) |
| `pnpm test` | Run the tests |
| `pnpm --filter @coreloom-uml/web test:e2e` | Run the web app's screen tests (Playwright + axe, API mocked, no backend; `pnpm --filter @coreloom-uml/web exec playwright install chromium` once) |
| `pnpm check-types` | Type-check every workspace |
| `pnpm changeset` | Add a changeset for the current pull request (required) |

## The CLI

[`@coreloom-uml/cli`](https://www.npmjs.com/package/@coreloom-uml/cli) connects a repository to
an instance. It needs Node.js 22+ and nothing else.

```bash
npx @coreloom-uml/cli login --api-url https://your-instance.example   # signs in through the browser
npx @coreloom-uml/cli pull --config <id>                             # writes AGENTS.md and the tools' files
npx @coreloom-uml/cli status                                         # compares them with the last pull
npx @coreloom-uml/cli map push --project <id>                        # sends a map of the code, never the code
npx @coreloom-uml/cli check --conformance --project <id>             # fails when the code contradicts a diagram
```

`pull` only writes the **managed block** between its `coreloom-uml:begin` and `coreloom-uml:end`
markers: everything outside it is yours, and a block edited by hand is left alone. Any change to
a settings file, a Git hook or a workflow is shown and confirmed first. See the
[CLI's README](apps/cli/README.md) for every command.

## Tech stack

| | |
| --- | --- |
| Back end | [AdonisJS](https://adonisjs.com) v7, PostgreSQL (Lucid), BullMQ on Redis, S3-compatible storage |
| Front end | React 19, Vite, TanStack Router, Query and Form, Tailwind CSS v4, every component from [coreloom-ui](https://github.com/eldenn/coreloom-ui) |
| API contract | Tuyau: an end-to-end typed client generated from the routes |
| Models | The Vercel AI SDK, with the user's own key or subscription |
| Sandboxes | [E2B](https://github.com/e2b-dev/E2B), Cloud or self-hosted |
| Tooling | TypeScript (strict), pnpm workspaces, Turborepo, Biome, ESLint + Prettier, Japa, Vitest, Changesets |
| Observability | OpenTelemetry traces to SigNoz, opt-in |

```
coreloom-uml/
├── apps/
│   ├── api/              # AdonisJS back end, organised by domain (app/<domain>/)
│   ├── web/              # React single-page app built with coreloom-ui
│   └── cli/              # @coreloom-uml/cli, the only package published to npm
├── packages/
│   ├── uml/              # the UML model and its Mermaid, PlantUML and JSON conversion
│   ├── catalog/          # agent conventions: rule packs, per-tool templates, the renderer
│   ├── codemap/          # the CodeMap format and the matching of diagrams against a map
│   ├── llm/              # model calls with the user's own key or subscription
│   ├── feature-flags/    # flag declarations and their evaluation
│   ├── auth-policy/      # password policy
│   └── config/           # shared TypeScript configuration
├── infra/                # Docker Compose stacks (dev, staging, production), E2B, SigNoz, workers
└── docs/                 # reference documentation
```

## Documentation

| | |
| --- | --- |
| [Features, in detail](docs/features.md) | Every feature route by route: sharing, the assistant, code maps, the GitHub App, agent conventions, skills, LLM providers, API keys |
| [Development notes](docs/development.md) | The stack choice by choice, the typed API client, background jobs |
| [Deploying](docs/deploying.md) | Docker images, releases, the Coolify staging and production stacks, observability |
| [CLI](apps/cli/README.md) | Every command of `@coreloom-uml/cli`, and its use in GitHub Actions |
| [Coreloom UML and coreloom](docs/coreloom.md) | What differs from [coreloom](https://github.com/eldenn/coreloom), the monorepo this one comes from |
| [`AGENTS.md`](AGENTS.md) | The conventions of this code base |

## Security

- **Your keys stay yours.** A saved LLM key is encrypted with a dedicated key, bound to its
  account, and never returned, logged or traced. Tool secrets never reach a generated file. The
  GitHub authorization you give your agents is encrypted too: an agent only gets a token for the one
  repository you approved, for 8 hours at most.
- **Untrusted code runs in sandboxes.** The server never clones or reads a repository itself:
  cloning, mapping and the model's own commands run in E2B sandboxes, cut off from the network
  when a model drives them.
- **Third-party skills are read first.** Only a copy that was scanned and approved by the
  administrator is ever installed.

Found a vulnerability? Report it privately, as [`SECURITY.md`](SECURITY.md) explains, rather than in a
public issue.

## Not yet included

- **Screen tests beyond the Code tab.** `apps/web` has Playwright + axe screen tests, as in
  coreloom-ui (`e2e/`, the API mocked from fixtures), for the project's Code tab only; the other
  screens have none yet. Vitest runs the Node unit tests (`src/**/*.test.ts`); `apps/api` is
  covered by Japa.

## Contributing

Issues and pull requests are welcome: [`CONTRIBUTING.md`](CONTRIBUTING.md) says how to set up, what
CI checks and how to write a changeset. Everyone taking part follows the
[Code of Conduct](CODE_OF_CONDUCT.md).

## License

Released under the [MIT License](LICENSE).
