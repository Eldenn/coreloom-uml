<div align="center">

# Coreloom UML

**Draw your software architectures in UML, and share them with a link.**

AdonisJS v7 · React 19 · TypeScript (strict) · pnpm · Turborepo

[![CI](https://github.com/Eldenn/coreloom-uml/actions/workflows/ci.yml/badge.svg)](https://github.com/Eldenn/coreloom-uml/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/Eldenn/coreloom-uml)](LICENSE)
[![Latest release](https://img.shields.io/github/v/tag/Eldenn/coreloom-uml?label=release)](https://github.com/Eldenn/coreloom-uml/releases)

</div>

---

## Table of Contents

- [What is Coreloom UML?](#what-is-coreloom-uml)
- [Tech Stack](#tech-stack)
- [Repository Layout](#repository-layout)
- [Requirements](#requirements)
- [Getting Started](#getting-started)
- [Common Scripts](#common-scripts)
- [Not yet included](#not-yet-included)
- [API client (Tuyau)](#api-client-tuyau)
- [Authentication](#authentication)
- [Background jobs](#background-jobs)
- [Deploying](#deploying)
- [Differences from coreloom](#differences-from-coreloom)
- [Forward-compatibility notes](#forward-compatibility-notes)
- [Contributing](#contributing)
- [License](#license)

## What is Coreloom UML?

Coreloom UML is a tool for software and system design. Work is organised in **projects**: a
project holds the design artifacts of one system or product: its architectures, its agent
conventions, its requirements and decisions, and the maps of its code. An **architecture** holds
several **diagrams** (views: C4 context, deployment, class, sequence, state, entity-relationship,
use case, activity, component, package), each written as Mermaid, PlantUML or JSON text and drawn live beside it.
Changes are saved automatically, with a version check so two tabs never overwrite each other
silently.

- **Sign-in is required.** The app runs with one **default account** described by the server's
  environment (`DEFAULT_ACCOUNT_EMAIL`, `DEFAULT_ACCOUNT_PASSWORD`, `DEFAULT_ACCOUNT_NAME`), created
  or updated at deploy time by `node ace account:ensure-default`. Self-registration is off unless
  `REGISTRATION_ENABLED=true`.
- **Projects.** `/projects` (CRUD) lists them with their architecture count. An architecture
  belongs to one project or to none: `GET /architectures` lists them all (`?projectId=` for one
  project), `POST /architectures` creates one in `projectId` (outside any project when it is
  omitted or null) and `PATCH /architectures/:id { projectId }` moves it (null takes it out).
  Deleting a project deletes its architectures. The app lists them all at `/architectures`; the
  editor is at `/architectures/:id`.
- **Sharing.** An architecture is private by default. It can be made **public** (anyone with the
  link sees it, read-only) or **protected** (the link plus an access code the server generates when
  the visibility is set; regenerating it shuts out everyone who entered the old one).
- **Workspace assistant.** An assistant panel answered by the user's own model (API key or
  subscription). Conversations belong to the account (`/assistant/conversations`: list, create,
  show, rename, delete, continue from a summary, a plain message, settle a research's proposals);
  each message says which architecture it is about. A message about an architecture
  (`POST /architectures/:id/assistant/conversations/:conversationId/messages`, with `…/context`
  for the gauge) reads its views and proposes view changes shown as diffs to accept, reject or
  undo, only through that architecture's routes. Deleting an architecture keeps the conversations,
  without the diagrams of the changes proposed for it (a database trigger empties them). A web
  research launched from the assistant (the panel's « From the web », which also needs
  `web-research`) stores its request and proposals (rules and the addresses of the pages read,
  never a quote of what was read) in the conversation. With `assistant-actions` too, a plain
  message sent with `auto` (the panel's « Auto ») lets the model read the account's projects, architectures and agent conventions and
  propose actions on them (create or rename a project, create, rename or duplicate an
  architecture, add, edit or remove an own rule, hold a ready-made rule; delete a project, an
  architecture or agent conventions; change who can open an architecture, replace its share link
  or access code, which the model never sees; with `agent-roles`, add a role from a ready-made
  one or written out, edit or remove a role; render the files of agent conventions, which the
  owner then pulls with the CLI; with `code-maps`, read a project's code maps, conformance and a
  diagram's links, map a GitHub repository, delete a code map or a review, stop following a
  repository, add or remove links to the code, resolve a review finding): each is stored pending, a deletion with what goes
  with it, and applied only when the owner accepts it (`…/messages/:messageId/actions/:index/accept` or
  `/reject`), through the same code as the matching route. The model may instead hand the message
  over to an architecture's diagram assistant or to a web research; nothing is stored then and the
  panel sends it again down that path. It is behind the `diagram-assistant` feature flag, off by
  default; session only.
  With `design-records` too, « Design from a brief » on a project's Design tab opens a new
  conversation whose messages carry `brief: { projectId }` (404 without the flags or for a project
  that is not the caller's): the model reads what the project records, then takes only the next
  step not done yet (asks at most three questions, proposes requirements, one decision with its
  options weighed, an architecture, then hands over to the diagram assistant). Each step waits for
  the owner to accept its card; the browser tab keeps which conversation is a brief, nothing more
  is stored.
  A conversation can also hold **files** (text or PDF, a PDF being read in the browser;
  `POST /assistant/conversations/:conversationId/files`): the owner's model summarizes each one
  part by part when it is attached, the text is kept gzipped in Drive, and every later message
  carries only the names and summaries, the model reading the passages it needs. With
  `assistant-repository` (and `code-maps`, `E2B_API_KEY`), the model also reads the GitHub
  repository a project follows in an E2B sandbox kept (paused) with the conversation: files,
  search, history, blame, and commands of its own once the sandbox is cut off the network. The
  owner has a **terminal** in that same sandbox
  (`POST /assistant/conversations/:conversationId/sandbox/commands`, streamed). With `web-search`
  and a search service set by the admin, the model can also search the web (`search_web`).
- **Requirements and decisions.** A project keeps why its architecture is what it is:
  **requirements** (`GET`/`POST /projects/:id/requirements`, `PATCH`/`DELETE /requirements/:id`:
  one checkable sentence, the quality it is about, `must` or `should`, an optional measure) and
  **decisions** (`GET`/`POST /projects/:id/decisions`, `PATCH`/`DELETE /decisions/:id`: the
  question, one to five options with what speaks for and against each, the one chosen, the
  consequences, a status `proposed`, `accepted` or `superseded`, and the requirements and diagrams
  of the project it names). A decision can also name parts of those diagrams (an element, a
  relation, a member, a step), each by its diagram and the one line that names it there, as the
  assistant's pointed parts are: the Design tab marks a part its view no longer has, and so does
  the design review. A decision that does not hold together is refused (422): an accepted
  one names its option, a superseded one may name the decision of the project that replaced it. The
  diagram assistant reads the requirements and the decisions still standing before it draws a view
  of the project. At most a hundred of each per project. These routes call no model. Behind the
  `design-records` feature flag, off by default; session only.
  **Design review**: `GET /projects/:id/design-review` says, with no model, what the records say
  against themselves (a `must` requirement no accepted decision serves, an accepted decision that
  names no diagram, a superseded one still named, a part its view no longer has);
  `POST /architectures/:id/design-review` has the owner's model read the architecture's views
  against the requirements and decisions, and stores its findings (`PATCH /design-findings/:id`
  marks one done or dismissed).
- **Milestones.** An architecture keeps named states of all its views (a release, a target, a
  state before a migration): `GET`/`POST /architectures/:id/milestones`,
  `GET`/`DELETE /architectures/:id/milestones/:milestoneId` and
  `POST /architectures/:id/milestones/:milestoneId/restore`. The editor's « History » button
  lists them, compares one with the current state or with another milestone (view by view, as a
  diff of the view's text) and restores one: a view that still exists keeps its id and links, one
  deleted since comes back, one added since is deleted. A milestone never changes; at most fifty
  per architecture (409 past it). No feature flag.
- **MCP server.** `POST /mcp` is a Model Context Protocol endpoint (Streamable HTTP, stateless)
  for coding agents: with an account API key (`Authorization: Bearer clu_…`, the `read` ability
  is enough) an agent lists the account's projects and their diagrams, reads a diagram as Mermaid,
  PlantUML or JSON and reads a project's latest generated AGENTS.md. With code maps turned on, it
  also returns how a project's diagrams match the code (`get_code_conformance`: open review
  findings and the deterministic match) and the processes no diagram documents
  (`list_undocumented_processes`). With requirements and decisions turned on, it lists a project's
  requirements and its decisions still standing (`list_requirements`, `list_decisions`), which a
  generated AGENTS.md also carries (the requirements and the accepted decisions). It never calls
  a model and only reads, but for one tool: with a key that has the `write` ability, an agent that
  had to go against the recorded design (or took a structuring decision nothing records) tells the
  owner with `propose_decision`. The decision is stored as a proposal on the project's Design tab,
  where the owner keeps or dismisses it; until kept, it counts for nothing, for the assistant or
  for coding agents (at most ten wait per project). It is behind
  the `mcp-server` feature flag, off by default; generated agent conventions say how to register
  it in each tool.
- **Tech watch.** A Watch page shared by the instance (`GET /watch/articles`, behind `tech-watch`):
  articles on AI and software engineering from the RSS/Atom feeds and the web searches the admin
  picks (`/admin/watch/*`: sources, blocked sites, an article's tags or hiding it), read daily by
  `RefreshWatchJob`, tagged with the same topics as the rules and skills by the skill tagger. Only
  the title, link, site, date and a short excerpt are kept. The assistant reads them too
  (`find_articles`).
- **Web search.** The admin sets one search service for the instance (Linkup today) in Settings
  (`GET`/`PUT`/`DELETE /admin/web-search`, its key sealed and never returned). Behind `web-search`,
  the web research and the assistant search through it, within a daily quota per account.
- **Jobs panel.** The admin's header lists the jobs of every queue (`GET /admin/jobs`: names,
  states and times, never a job's data).

The business rules (RM-xx, referenced in the code) are in the scoping document. The monorepo comes
from [lightloom](https://github.com/eldenn/lightloom) (itself [coreloom](https://github.com/eldenn/coreloom)
stripped down); the whole front end is built with [coreloom-ui](https://github.com/eldenn/coreloom-ui).

## Tech Stack

| Domain | Choice |
|---|---|
| Package manager | pnpm (workspaces) |
| Monorepo orchestration | Turborepo (local cache only) |
| Backend | AdonisJS v7 |
| Auth | `@adonisjs/auth` session guard, file-backed sessions — no Redis; access tokens guard for API keys |
| Frontend | React 19 + Vite + TanStack Router, every component from [coreloom-ui](https://github.com/eldenn/coreloom-ui) (shadcn registry `@coreloom`, see `apps/web/AGENTS.md`) |
| Data fetching (web) | TanStack Query (`@tanstack/react-query`) — every API read/write goes through a query/mutation hook wrapping the Tuyau client |
| Forms (web) | TanStack Form through coreloom-ui's `useAppForm`, validated with zod |
| i18n (web) | coreloom-ui's `CoreloomI18nProvider` for component strings + the app's own `src/messages.ts` (`useT()`); `en` source of truth, `fr` shipped |
| API contract | Tuyau (`@tuyau/core`) — end-to-end typed client generated from the AdonisJS routes |
| Request / response validation | VineJS (backend only; the Tuyau client infers `apps/web`'s types from it) |
| Database | PostgreSQL |
| ORM | Lucid |
| Rate limiting | `@adonisjs/limiter`, in-memory store |
| Background jobs | BullMQ via `@nemoventures/adonis-jobs` + Redis (`@adonisjs/redis`). Dedicated `queue:work` worker process; `bull-board` container to inspect / retry / remove jobs. |
| Mail | `@adonisjs/mail` (SMTP), Mailpit locally |
| Object storage | `@adonisjs/drive` (S3 driver); MinIO locally, real S3/R2/Spaces elsewhere. `DRIVE_DISK=fs` falls back to the local filesystem (tests, CI). Account **avatar upload** exercises it end to end — private disk, MIME + 5 MB validation at the boundary, bytes streamed back through an authenticated route. |
| Security headers | `@adonisjs/shield` (API), CSP + hardening headers at nginx (web) |
| Observability | OpenTelemetry traces → SigNoz, opt-in via `OTEL_*` env |
| Code quality | Biome (`apps/api`, root); ESLint + Prettier with coreloom-ui's rules (`apps/web`) |
| Unit & integration tests | Japa (`apps/api`). `apps/web` screen tests (Playwright + axe, as in coreloom-ui) are not written yet — see [Not yet included](#not-yet-included). |
| UI | coreloom-ui (Tailwind CSS v4, Radix, shadcn), installed into `apps/web/src/components` |
| Diagrams | coreloom-ui's `DiagramEditor` / `UmlDiagram`; the UML model and its Mermaid, PlantUML and JSON conversion in `packages/uml`, shared by the web app and the API |
| Agent conventions | `packages/catalog`: the ready-made rule packs, slot registry and per-tool templates from which `renderAgentContext` deterministically renders an `AGENTS.md` (plus pointer files for tools that do not read it natively); `apps/cli` (`@coreloom-uml/cli`, published on npm) writes them into a repository |
| Code maps | `packages/codemap`: the `CodeMap` format (files, symbols and the links between them, never source code), the importer of graphify's `graph.json`, entry point detection, and the deterministic matching of diagrams against a map; `coreloom-uml map push` (`apps/cli`) sends one from a repository |
| LLM (bring your own key) | `packages/llm`: the Vercel AI SDK (`ai` 7, `@ai-sdk/*`) behind every model call (rule proposals, the assistant, web research, reviews, convention tests); Anthropic, OpenAI, Mistral, Ollama and OpenAI-compatible servers (allowlisted), or a ChatGPT or Claude subscription |
| Sandboxes | [E2B](https://github.com/e2b-dev/E2B) (Cloud, or self-hosted from `infra/e2b/`): code maps from GitHub, the assistant's repository, web research, convention tests |

## Repository Layout

```
coreloom-uml/
├── apps/
│   ├── api/                  # AdonisJS v7 backend — same app/ domain layout as coreloom
│   │                         #   app/architectures/ is the reference domain — copy it for new user-owned resources
│   ├── web/                  # React 19 + Vite SPA built with coreloom-ui (sign-in, architectures, editor, settings)
│   └── cli/                  # `@coreloom-uml/cli` (npm): pulls agent conventions, sends code maps
├── packages/
│   ├── config/               # Shared TypeScript config — copied from coreloom, unmodified
│   ├── auth-policy/          # Password policy — copied from coreloom (consumed from source, no build step)
│   ├── uml/                  # UML model + Mermaid/PlantUML/JSON conversion, shared by web and api (zod only)
│   ├── catalog/              # Agent conventions: rule packs, slots, per-tool templates, renderAgentContext (zod only)
│   ├── codemap/              # The CodeMap format, graphify importer, entry points, diagram matching (zod only)
│   ├── llm/                  # Calls with the user's own LLM key or subscription: providers, allowlist,
│   │                         #   rule proposals, assistant, research, coding trials
│   └── feature-flags/        # Feature flag declarations and their evaluation, shared by web and api (zod only)
└── infra/
    ├── docker-compose.yml            # local dev: postgres (+ postgres-init, which creates the dev and
    │                                 #   test databases on every `up`) + redis + mailpit + minio + bull-board,
    │                                 #   and the skill-scanner, skill-tagger and convention-evals workers behind profiles
    ├── docker-compose.staging.yml    # Coolify staging stack
    ├── docker-compose.production.yml # Coolify production stack
    ├── e2b/                          # self-hosted E2B sandboxes (code maps from GitHub, the assistant's
    │                                 #   repository, web research, convention tests), started on demand
    ├── evals/                        # Harbor environment and agents of the convention tests
    ├── skill-scanner/                # SkillSpector lock and upgrade notes
    ├── skill-tagger/                 # skill tagger model notes and its study
    ├── signoz/                       # vendored SigNoz config (staging observability)
    └── .env.staging.example          # staging environment variables
```

## Requirements

- **Node.js** 26+
- **pnpm** 11+ (via Corepack: `corepack enable`, or `mise install`)
- **Docker** + Docker Compose (for PostgreSQL, Redis, Mailpit, MinIO)

## Getting Started

```bash
# 1. Install
corepack enable
pnpm install

# 2. Set up environment variables
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
# Generate a real APP_KEY (32+ random bytes) rather than shipping a fixed one:
#   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
# then set it in apps/api/.env

# 3. Start Postgres, Redis, Mailpit and MinIO
docker compose -f infra/docker-compose.yml up -d

# 4. Run migrations
pnpm --filter @coreloom-uml/api migration:run
pnpm --filter @coreloom-uml/api exec node ace account:ensure-default   # DEFAULT_ACCOUNT_* from apps/api/.env

# 5. Start everything in dev mode
pnpm dev

# 6. (optional) Run the job queue worker in a separate terminal
pnpm --filter @coreloom-uml/api queue:work

# 7. (optional) Scan the skills' copies with SkillSpector (see infra/skill-scanner/README.md)
docker compose -f infra/docker-compose.yml --profile skills up -d skill-scanner

# 8. (optional) Tag the skills (see infra/skill-tagger/README.md; on a Linux or macOS host,
#    `pnpm --filter @coreloom-uml/api queue:tag` does the same without Docker)
docker compose -f infra/docker-compose.yml --profile skills up -d skill-tagger

# 9. (optional) Run the convention tests worker (needs the E2B_* values; see infra/evals/README.md)
docker compose -f infra/docker-compose.yml --profile evals up -d convention-evals
```

By default:

- API runs at `http://localhost:3333`
- Web runs at `http://localhost:5173`
- Mailpit (catches every outgoing email in dev) runs at `http://localhost:8025`
- MinIO (S3-compatible object storage for `@adonisjs/drive`) — S3 API at
  `http://localhost:9000`, web console at `http://localhost:9001`
  (`minioadmin` / `minioadmin`)
- bull-board (job queue dashboard) runs at `http://localhost:8082`

## Common Scripts

| Command | Description |
|---|---|
| `pnpm dev` | Run all apps in development mode |
| `pnpm dev:all` | Run the whole app: the self-hosted E2B install (`e2b:up`: the host is set up and the artifacts and base template fetched on its first start only, see [Agent conventions](#agent-conventions)), the Docker services and the skills and convention tests workers (`infra:up`, which builds their images only when they are missing: run `pnpm --filter @coreloom-uml/api infra:build` after changing their code), migrations, then the API, the web app and the job worker (turbo tasks `infra:up` → `migration:run` and `e2b:up` → `queue:work`, beside `dev`). Needs the `E2B_*` values in `apps/api/.env` |
| `pnpm build` | Build every workspace (cached) |
| `pnpm lint` | Lint the repo (Biome for `apps/api`, ESLint + Prettier for `apps/web`) |
| `pnpm test` | Run tests (Japa for `apps/api`) |
| `pnpm check-types` | Type-check all workspaces |
| `pnpm changeset` | Add a changeset for the current PR — required, see [Releases and production](#releases-and-production) |

## Not yet included

Deliberate gaps — the scaffolding assumes you'll fill these in for your project:

- **`apps/web` screen tests.** They will be Playwright + axe, as in coreloom-ui. Vitest only runs
  Node unit tests (`src/**/*.test.ts`, `passWithNoTests: true`). `apps/api` is covered.

See [Differences from coreloom](#differences-from-coreloom) for the pieces that
were cut on purpose and how to bring them back.

## API client (Tuyau)

`apps/web` calls the API through a fully typed client — `apps/web/src/lib/client.ts`,
built on `@tuyau/core`. Request bodies/queries come from the route's Vine input
validator, responses and typed errors from the controller's return type, e.g.:

```ts
const { user } = await client.api.auth.login({ body: { email, password } })
```

The type registry lives in `apps/api/.adonisjs/client/registry/` and is
regenerated by an assembler hook (`apps/api/adonisrc.ts`) on `pnpm dev` /
`node ace serve`. It is **committed** (tracked despite `.adonisjs/` being
git-ignored), like a lockfile — re-run the dev server and commit the result
whenever routes, input validators, or controller response shapes change.

## Authentication

Coreloom UML ships its own email/password authentication: `@adonisjs/auth`'s
session guard against a local `users` table, file-backed sessions (no
Redis), and scrypt password hashing. CORS is locked to the web app's exact
origin with `credentials: true`, so the session cookie only ever crosses
that one origin — the same trust boundary coreloom's Logto integration
relies on, just without a second identity service to run locally.

Password strength is enforced with `packages/auth-policy` — the exact same
package coreloom uses to describe its password policy to Logto — so the
policy definition doesn't fork if this ever moves to a hosted IdP.

Registration, forgotten passwords, and email verification all send an email
via `@adonisjs/mail`. Password-reset and verification links are stateless
signed/encrypted tokens (`AdonisJS`'s `encryption` service, see
`app/auth/services/email-token.ts`) — no extra database table, and a reset
link is invalidated the moment the linked password actually changes.

### API keys

Scripts and agents reach the projects and architectures API with an API key instead of a
session: `Authorization: Bearer clu_…`. Keys are created, listed and revoked
from the Settings page (`/account/api-tokens`, session only — a key cannot
manage keys). They use `@adonisjs/auth`'s access tokens guard (`api`), stored
hashed in `auth_access_tokens`; the secret is shown once, at creation.

- Each key is named, has a `read` and/or `write` ability, and expires after
  1 to 365 days or never. `GET` needs `read`, every other method `write`
  (403 otherwise). A key with the `secrets` ability (given alone, never with
  another) reads the values of the agent tools' variables and nothing else: it
  is the CLI's key for `coreloom-uml mcp run`.
- Only the `/projects`, `/agent-configs`, `/architectures`, `/rule-packs`, `/role-presets`,
  `/code-maps`, `/code-map-suggestions` and `GET /skills…` routes, and `/mcp`, accept a key
  (`middleware.auth({ guards: ['web', 'api'] })` + `middleware.tokenAbility()`).
- A key cannot `force` a diagram save: on a version conflict it gets the 409
  and must reload the latest version.
- Each key is limited to 120 requests per minute (`apiTokenThrottle`); an
  account holds 20 keys at most. Both are in `app/api-tokens/constants`.

### Feature flags

Some features are behind a flag, declared in `packages/feature-flags` and off by default. The
default account (`DEFAULT_ACCOUNT_EMAIL`) is the instance's admin: it alone sees the **Feature
flags** screen, where it turns a flag on or off, rolls it out to a share of accounts, or targets
accounts by email or id, and reads who changed what. The API enforces each flag (a route behind an
off flag answers 404); everyone else reads their evaluated flags from `GET /features`. With no
default account configured, nobody can change the flags and they keep their stored state.

### Code maps

A code map (`app/code-maps/`, tables `code_maps` and `diagram_code_links`) is the structure of a
repository at one commit (files, symbols, the links between them, never source code) held by one
of the owner's projects. The row is the header (source, repository, branch, commit, extractor,
status, counts); the map itself is a gzipped `CodeMap` in Drive (`code-maps/<projectId>/…`). The
routes sit behind the `code-maps` feature flag, off by default, take the session or an API key
(`write` to upload), and never call a model.

- `POST /projects/:id/code-maps` takes a multipart `file` (50 MB at most, `.json` or `.gz`):
  graphify's `graph.json` (read by `importGraphify`) or a map the CLI already normalized (checked
  by `parseCodeMap`), plain or gzipped. Inflating is capped, and anything that does not pass is a
  422 with its problems. `repositoryUrl`, `branch` and `commitSha` fields win over the map's
  header; a user name or token in the repository URL is dropped. A project keeps its 5 newest
  maps: the older ones are deleted with their file. Projects report `codeMapCount`.
- `GET /projects/:id/code-maps` lists them, newest first (paginated); `GET /code-maps/:id` adds
  the summary (folders, communities, entry points detected again on each read, counts);
  `DELETE /code-maps/:id` deletes it and its file.
- `GET /code-maps/:id/links?diagramId=` matches a diagram of the map's project against it
  (`matchDiagram`) with the owner's stored links; `PUT` replaces that diagram's links
  (`suggested`, `confirmed` or `ignored`) and answers with the new match. Links are keyed by code
  key, not by map, so they outlive the map they were made on.
- `GET /code-maps/:id/processes` lists the flows from entry points that no diagram documents.
- `GET /projects/:id/code-maps/conformance?codeMapId=` matches every diagram of the project the
  map can check against it (the project's newest ready map when `codeMapId` is left out; 409 when
  there is none) and weighs each finding: `error` when the code contradicts the diagram (an
  element nothing matches, a drawn dependency the code lacks), `warning` when the diagram is
  behind the code (a link to code that is gone, a dependency it does not draw). It also counts the
  diagrams it cannot check and the undocumented processes, which never weigh. `read` is enough.
  `coreloom-uml check --conformance` reads it in CI.

The CLI sends a map from a repository: `npx @coreloom-uml/cli map push --project <id>` runs
graphify on the machine (no model), turns its graph into a `CodeMap` there and uploads it gzipped,
labelled with the Git remote, branch and commit (see the [CLI README](apps/cli/README.md), which
also has a GitHub Actions workflow that sends one on every push).

The server can also read a **public GitHub repository** itself:
`POST /projects/:id/code-maps/github` `{ url, branch? }` (github.com only, the default branch when
`branch` is left out) creates a `pending` map and answers 202; 409 while the project already has
one being read, 503 when `E2B_API_KEY` is not set. `ImportGithubCodeMapJob` runs on its own queue
(`code-maps`, one job at a time) and maps the repository in an E2B sandbox of its own
(`mapRepository`, in the same kind of sandbox as the assistant's repository tools): the code is
cloned and read there and never reaches the server. The sandbox holds nothing of ours and runs
two fixed command lines: it clones one commit with no submodules, symlinks, hooks, LFS or
credentials, refuses more than 200 MB, 20,000 files or 5 minutes, drops any committed
`graphify-out/` (never reused: the map is always extracted again; the repository's own
`.graphifyignore` is kept and wins over the default one) and runs graphify with
`GRAPHIFY_BACKEND=none`; only the `graph.json`, gzipped, leaves it, and it is killed whatever
happened. The worker checks and stores the graph like an upload (`ready`), or fails the map with
a reason (`failed`); a sandbox that cannot be started is tried 3 times. The web app polls a map
while it is `pending` or `running`. The sandboxes start from an E2B template of ours (E2B's base
plus graphify, pinned to the version the importer reads), which `node ace assistant:setup` builds
on the E2B install the first time: run it once locally after setting the three `E2B_*` values
(see `infra/e2b/` below for a local install), and run the queue worker too.

**Proposed diagrams.** The owner's own model (provider and key in the body, used for that call
only, counted against the LLM limit, session only) can propose the diagrams worth drawing for a
ready map. `POST /code-maps/:id/suggestions` hands it an outline of the map (`outlineCodeMap`:
folders and the imports between them, the most linked classes, where processes start — the entry
points, or else the functions nothing in the repository calls — and the outside packages; never
source code) with the titles of the project's views, and stores up to 8 proposals (table
`code_map_suggestions`: kind, title, reason, the folder, class or start keys it covers) and
`code_maps.suggested_at`. A new list replaces the proposals not drawn yet. `GET` lists them,
`PATCH /code-map-suggestions/:id` sets one aside or brings it back, and
`POST /code-map-suggestions/:id/draft` (also behind `diagram-assistant`) has the model draw it
(`structureSlice` for a package, component or class view, `flowSlice` for a sequence or activity
view) as a new view in a new assistant conversation of one of the project's architectures, where
accepting it stores its links to the code as confirmed. The web app asks for the list once, by
itself, the first time a ready map without proposals is shown with a provider set.

**A diagram on request.** The architecture's assistant draws from the code map too:
`POST /architectures/:id/assistant/conversations/:conversationId/messages` with `codeMapId` (a
ready map of the architecture's project, behind `code-maps` as well) reads the message as a
request for one diagram. The model first names the code the request is about
(`resolveDiagramRequest`: the same outline, plus the folders, classes, functions and methods
whose name holds a word of the request, and the conversation so far), then draws that part of the
map as for a proposal. The view is stored in the conversation as a pending change with its links
to the code; when nothing matches, the answer is a sentence and nothing is drawn. Without
`codeMapId` the route is the assistant's own. In the web app, "Ask the assistant" on the Code tab
opens an architecture's assistant with "Draw from the code" switched on.

**Source code.** A sequence, activity or class diagram drawn from a map (a message with
`codeMapId`, a proposal's draft, a process proposal) also reads the source of the files it covers,
for what a map cannot show: the order of the calls, conditions, loops, error paths, attributes.
`readSource` reads them at the map's commit in an E2B sandbox of its own, which fetches that one
commit from GitHub and is killed once the files are read (the server itself asks GitHub for no
file): at most 8 files, 12,000 characters each and 48,000 in all (a larger file is cut to 60 lines
from each node), with an installation token made for that fetch and revoked at once when the owner
reaches the repository through the GitHub App, with none otherwise. The owner's model may then
look at the repository by itself before it draws or reviews: the sandbox is first cut off every
network, the model runs a few commands of its own in it (never with the token), and what they
printed is read with the files. The workspace assistant has the same in its conversation's sandbox
(`run_repository_command`), under the same rule: no network and no secret where the model runs a
command. The code goes to the owner's model for that one call and is never stored,
logged or returned; a map still holds none. The stored answer ends with what was read, or why
nothing was: the map names no GitHub repository, it has no commit, the repository could not be
read, or the files were not found at that commit (a map pushed from a subfolder, a commit never
pushed). The view is then drawn from the structure only. Package and component diagrams read no
source.

**Conformance reviews.** `POST /code-reviews` starts a review of a project's diagrams against a
ready map (no model call); the browser then sends each diagram in turn to
`POST /code-reviews/:id/diagrams/:diagramId`, one call of the owner's model each (with
`includeSnippets`, it also reads the source of sequence, activity and class diagrams in a sandbox,
as above). `GET /projects/:id/code-reviews` and `GET /code-reviews/:id` read them,
`PATCH /code-review-findings/:id` resolves a finding, `DELETE /code-reviews/:id` deletes one. A
project keeps its ten newest reviews. Their open findings feed the conformance route, the MCP
tools and `check --conformance`.

#### GitHub App (private repositories, pushes)

With a GitHub App set up, the server also reads the **private repositories** a user installed the
App on, and a project can **follow** one: each push on its branch reads it into a new map.

- **Connecting.** The "From GitHub" card opens GitHub's page to install the App (choosing its
  repositories), then GitHub's authorization page; `/github/callback` posts GitHub's `code` to
  `POST /github/connection` with the `state` it was given (encrypted, bound to the user, 10
  minutes). The API trades the code for a user token, lists the repositories the user reaches
  through the App's installations (`GET /user/installations/:id/repositories`), revokes the token
  and keeps only that list (`github_repository_grants`). Nothing else is stored: no user token, no
  installation token.
- **Reading.** `POST /projects/:id/code-maps/github` is unchanged; when the owner has a grant on the
  repository, `ImportGithubCodeMapJob` makes an installation token for that repository only, with
  `contents: read`, hands it to the sandbox's clone (git gets it as an HTTP header through its
  environment, never in the URL, the command line or a file; graphify never gets it), and revokes
  it once the sandbox answered. It never reaches Redis, the database or a log. `follow: true` makes the project follow
  the repository (`GET|DELETE /projects/:id/code-maps/github/follow`).
- **Webhook.** `POST /github/webhook` checks `X-Hub-Signature-256` over the raw body before reading
  anything. A push on a followed branch queues `FollowGithubPushJob` (same `code-maps` queue), which
  starts a new map unless the newest one is already at that commit or one is waiting; the
  `installation` (deleted), `installation_repositories` (removed) and `github_app_authorization`
  (revoked) events delete the grants GitHub took away.

The simplest way to set it up is from the web app: **Settings → GitHub App → Create the GitHub
App** (admin account only, `code-maps` flag on). The browser posts a manifest to GitHub (GitHub's
"manifest flow": the settings below, filled in), the admin confirms the name there, and GitHub
comes back to `/github/app-created` with a `code`, which `POST /admin/github-app` trades for the
App's id, client id and secret, private key and webhook secret
(`POST /app-manifests/{code}/conversions`). They are stored in `github_app_registrations`,
encrypted with `APP_KEY`, and never answered or logged: `GET /admin/github-app` shows the App and a
link to its GitHub page. `DELETE /admin/github-app` forgets it, with every user's repositories and
follows read through it; delete it on GitHub as well (its settings link). The webhook URL is
`<API_URL>/github/webhook` (set `API_URL` on the `api` service, the compose files do); when it is
not a public HTTPS address, the App is created without a webhook: private repositories are read,
but pushes are not followed. Changing `APP_KEY` makes the stored App unreadable: create it again.

Or create a GitHub App yourself (Settings → Developer settings → GitHub Apps → New):

| Setting | Value |
| --- | --- |
| Homepage URL | the web app's URL |
| Callback URL | `<web app>/github/callback` |
| Request user authorization (OAuth) during installation | off |
| Setup URL | `<web app>/github/callback`, with "Redirect on update" on |
| Webhook URL | `<API>/github/webhook`, active |
| Webhook secret | a long random string (`GITHUB_APP_WEBHOOK_SECRET`) |
| Repository permissions | Contents: read-only (Metadata: read-only comes with it); nothing else |
| Subscribe to events | Push |
| Where can it be installed | Any account, or only yours |

Then set on the `api` and `queue-worker` services: `GITHUB_APP_ID` (App ID), `GITHUB_APP_SLUG`
(the name in the App's public URL, `github.com/apps/<slug>`), `GITHUB_APP_CLIENT_ID`,
`GITHUB_APP_CLIENT_SECRET` (generate one), `GITHUB_APP_PRIVATE_KEY` (generate one; the `.pem`
content, its line breaks written `\n` on one line, or base64-encoded whole) and
`GITHUB_APP_WEBHOOK_SECRET`. All six or none: when all six are set they win over the App created
in the settings; with one missing, the settings decide (no App there: only public repositories
can be read). The `installation`, `installation_repositories` and
`github_app_authorization` events are sent to every App without subscribing.

### Agent conventions

An agent configuration (`app/agent-configs/`, tables `agent_configs`, `agent_config_ready_rules`,
`agent_config_rules`, `agent_config_generations`) sits in one of the owner's projects (at most one
per project) or outside any, like an architecture. It has a name and holds the ready-made
rules accepted from the catalog, the owner's own rules, the owner's notes and the target tools.
Those are the source of truth; files only exist in its generations, rendered by
`renderAgentContext` from `packages/catalog`.

- `GET /rule-packs` serves the catalog: every pack, its groups (one per slot, `pick` `one` or
  `many`) and their ready-made rules with the lines they write, and `applied` on the rules that
  also produce a generated file besides AGENTS.md. The web app always shows the server's version.
- `GET /agent-configs` lists them (`?projectId=`, `?search=` on the name, paginated);
  `POST /agent-configs` creates one (`projectId` omitted or `null`: outside any project; 409 when
  the project already holds one); `GET|PATCH|DELETE /agent-configs/:id` reads, updates (omitted
  fields are left as is, `projectId` moves it, `null` takes it out of its project) and deletes it;
  `PUT …/ready-rules/:slot` replaces the ready-made rules held for one group (`[]` removes
  them; checked with the catalog's `acceptedProblem`, 422 otherwise);
  `POST|PATCH|DELETE …/rules[/:ruleId]` manage the owner's own rules (50 at most, in any of the
  catalog's sections).
- `POST …/generations` renders the current state into an immutable generation (files with their
  managed block and `blockHash`, recommendations; the newest 50 are kept). `GET …/generations`
  lists them, `GET …/generations/latest` is what the CLI pulls. CLIs that name a configuration
  by its project still pull `GET /projects/:id/agent-config/generations/latest`.
- The `Project` section of the files and the diagrams rule proposals can read come from the
  project's architectures; outside a project, from the owner's architectures outside any project,
  with the configuration's name as the project's.
- Every read and write of the configuration returns `impact`: the latest generation's inputs and
  the current state are both rendered with the current catalog and compared, giving `stale`, the
  changed slots and, per file, the changed sections (`null` before the first generation).
- `revision` goes up on every change to the ready-made rules held, the owner's rules, notes or
  targets. A held rule the catalog no longer has is left out of every read and render.
- No input may contain the `coreloom-uml:` marker prefix (422).

On the web, the « Agent conventions » page (`/agent-configs`, in the sidebar and ⌘K) lists every
configuration with the project that holds it, if any, and creates one with or without a project;
each has its own page (`/agent-configs/:id`), where it can be renamed or moved to another project
or out of any. A project page's « Agent conventions » tab shows that project's configuration, or
creates one in it. Both (`apps/web/src/agent-configs/`) walk through it: choose the target tools, browse the ready-made rules by pack (search, « Applied »
and « Held » filters) and accept them one by one, each change saved at once, write or accept
other rules, generate, then read the files, their
changes since the previous generation and the recommendations, and copy the CLI command that
installs them. When `impact.stale` is true the tab shows a « To regenerate » badge and lists what a
new generation would change.

The CLI (`apps/cli`, published as `@coreloom-uml/cli`, see its
[README](apps/cli/README.md)) writes the latest generation into a repository:
`npx @coreloom-uml/cli pull --api-url <url> --config <id>`, authenticated by an API key (`read`
is enough) from `CORELOOM_UML_API_KEY` or `coreloom-uml config set-key`. It only rewrites the
managed block between the `coreloom-uml:begin` / `coreloom-uml:end` markers, records what it wrote
in `.coreloom-uml.json` (no secret), and stops (exit code 2) rather than overwrite a block edited by
hand. `status` compares the local blocks with that manifest. It is a single ESM file bundled by
tsup with the catalog inside; its tests (Vitest) run against a fixture HTTP server.

Besides the tools' own files, a generation renders the gates that enforce what a tool cannot by
itself: Git hooks in `.githooks/`, a GitHub Actions workflow (rule `git.ci-workflow`), a
sandboxed development container (`.devcontainer/`, rule `security.sandbox`, an allowlist
firewall) and, from the project's package diagrams, a `.dependency-cruiser.cjs` that refuses the
dependencies no arrow draws. `POST /agent-configs/:id/imports` turns an existing agent file (or a
web research's findings) into rule proposals with the owner's model.

**Roles** (behind `agent-roles`): `POST|PATCH|DELETE /agent-configs/:id/roles[/:roleId]` adds a
role (a mission, the folders it works in, its rights), written out or from a ready-made one
(`/role-presets`, from agency-agents at a pinned commit); `GET …/roles/suggestions` suggests the
ones sharing topics with the rules held. Each role is rendered once per target tool that can run
one; a right is enforced only when the tool refuses it by itself, an instruction otherwise.

**Tools** (behind `agent-tools`): `POST|PATCH|DELETE /agent-configs/:id/tools[/:toolId]` attaches
an MCP server or an HTTP API, typed by the owner (`{ tool }`), built in (`{ builtin:
'coreloom-uml' }`) or taken from the tool catalog (`{ catalogTool: <id>, slug? }`, below), and
every generation writes it into each target's MCP settings.
`PUT|DELETE …/tools/:toolId/values/:name` (session only) saves the value of one of its variables,
sealed with `AGENT_SECRETS_ENCRYPTION_KEYS` and never shown again; only the CLI reads it back,
from `GET …/generations/:generationId/tools/:slug/launch` with a `secrets` key, over HTTPS, each
time `coreloom-uml mcp run` starts that server. No file ever holds a value.

The **tool catalog** (`app/tools/`) is fed by a weekly read of the
[official MCP registry](https://registry.modelcontextprotocol.io) (`RefreshToolsJob`, Monday
07:00 UTC, no key needed): the whole registry the first time, then only what changed since the
last complete read. It keeps the latest version of every server and turns it into a tool: a
remote server over streamable HTTP first, else an npm, PyPI or OCI package started over standard
input and output, pinned to its version, with the variables and headers it declares (never a
value). A version nothing can start as rendered (SSE, `.mcpb` bundles, runtime arguments, a URL
with variables…) is kept with the reason. Every new version waits for the admin, who approves or
rejects it (`PATCH /admin/tool-versions/:id`) or blocks a whole server (`PATCH /admin/tools/:id`),
from `GET /admin/tools` (filtered by `state`: `attachable`, `pending`, `unsupported`, `rejected`,
`blocked`). Owners see only the approved ones (`GET /tools`) and attach the newest approved
version, which their convention keeps until they attach it again; such a tool only takes new
instructions.

```bash
node ace tools:setup                            # schedule the weekly read when TOOLS_REFRESH_ENABLED=true
node ace tools:refresh                          # read the registry now
node ace tools:review <registry name>           # approve its latest version (--reject, --reason "…")
node ace tools:block <registry name> --reason "…"  # keep it from being attached (--unblock to undo)
```

**Convention tests** (behind `convention-evals`, with `E2B_API_KEY` and the `convention-evals`
worker): `POST /agent-configs/:id/evals` (202) runs the rendered files against a coding task in
E2B sandboxes, with and without the conventions, paid with the owner's own provider;
`GET …/evals/plan`, `GET …/evals` and `GET …/evals/:runId` show what it will run and the results.
Every kind runs through our own harness, the model being called from the worker so no credential
enters a sandbox; the trial is graded in its sandbox, never on the server. A run spends at most
5 US dollars (measured tokens times a dated price table) and stops past its time limit. Running a
coding agent's own CLI (Claude Code, Codex) with a saved key in the sandbox exists but stays
refused until the tests have an E2B install whose logs are not kept (`CONVENTION_EVALS_CLI_PATH`,
off by default). Every text of a trial is filtered for secrets before it is stored; a match stores
the trial as `leaked` with no output and stops the run.

#### Skills

Every generation also lists third-party skills (Agent Skills `SKILL.md` folders) that fit the
rules held and the project, or go against those rules. Suggestions draw from the hand-picked skills of
`packages/catalog/src/skills-data.ts` and the eligible skills of the API's `skills` table (below);
all are links only, each pinned to a tag or a commit, and generating fetches nothing.
`matchSkills` is deterministic: for each affinity whose slot holds a rule, −1 when one is among the
rules the skill goes against, +1 when one is among the rules it fits; a
diagram affinity counts +1 when the project holds a diagram of one of its kinds (C4, sequence…). A
skill is compatible with a score of at least 1 and no −1 (5 at most), conflicting as soon as it has
a −1 (3 at most, each with its reasons), and only suggested for one of the configuration's targets.
The generation stores a copy of each suggestion with its security audits, so an older generation
keeps showing what was suggested then. The screen and the end of `coreloom-uml pull` show them as
links only, never as a command to run, marked as third-party resources not checked by Coreloom.

The catalog grows on its own and keeps everything it finds. Every Monday at 06:00 UTC the
`RefreshSkillsJob` (BullMQ, run by the `queue:work` worker) reads every source the administrator
keeps switched on in the Skills screen's **Sources**: two registries, [skills.sh](https://skills.sh)
and [Smithery](https://smithery.ai/skills) (its top skills, only those of a verified publisher with
a quality score of at least 0.8), and any GitHub repository of a trusted publisher, whose folders
holding a `SKILL.md` are listed whole, or, when it has a `.claude-plugin/marketplace.json`, the
skills of the plugins that marketplace lists, those of other repositories included (at most 100
per source). What Smithery or a trusted repository lists needs no installs or audit to be suggested
(a bad skills.sh audit still counts; the copy is scanned and approved like any other). skills.sh is searched
for each query of `packages/catalog/src/skill-search-plan.ts`, each with a topic and, for the ones
that fit a question or a diagram kind, the affinity its results get. Every skill found is kept in
the `skills` table, with its installs, audits, licence, topics and when it was first and last seen,
and each run adds a row per skill to `skill_snapshots`, so the history can be charted. A found skill
is **eligible** (suggested) only with at least 500 installs, a passing security audit (Gen, Socket,
Snyk: safe or low risk only), an open licence and a `SKILL.md`, which is then pinned to the current
commit (re-pinned only when its folder changes); otherwise it stays catalogued with the reason. Up to
200 skills are checked on GitHub per run, most installed first (10 without `SKILLS_GITHUB_TOKEN`);
the rest wait for the next run. A failed search or audit request stops the run without changing
anything.

```bash
node ace skills:setup                      # copy the hand-picked skills; schedule the search when SKILLS_REFRESH_ENABLED=true
node ace skills:refresh                    # run the search now
node ace skills:classify                   # queue a tagger run: tags and skill scores (the search and the admin queue it too)
node ace skills:block <slug> --reason "…"  # never suggest it again (--unblock to undo)
```

`skills:setup` runs on every deploy after the migrations (see `infra/docker-compose.*.yml`), where
`SKILLS_REFRESH_ENABLED` defaults to `true`. The admin does the other two from `/skills` as well:
"Search now" in the page's header, and "Stop suggesting" / "Suggest again" in a skill's sheet.

After each search, the folder of every skill that may be suggested is copied (files in Drive, the
list in `skill_versions`) and the admin reads each new copy before approving it, in the skill's
sheet on `/skills` (the admin's "Copy" filter lists the skills with a copy to review; "Sync now"
reads one skill's audits and pin again and copies it without waiting for the next search, with the
installs, affinities and tags the last search found). Each copy is first scanned by NVIDIA's [SkillSpector](https://github.com/NVIDIA/SkillSpector),
static analysis only, by the `skill-scanner` worker (its own image and service, on the
`skill-scans` queue: see `infra/skill-scanner/README.md`); a copy it scanned whole and does not
recommend against is approved as it is. Any other (never scanned, a scan that failed, passages left
unchecked, which the sheet lists with their file and lines, or a recommendation not to install) is
approved only through a dialog that warns the admin and takes their written reason, kept on that copy.
From the same sheet the admin can ask their own model (the provider set in the settings) to read the
copy next to the scan: it says of each finding and each unchecked passage whether it sees a risk
there. That reading is a help, never a verdict, and changes nothing to what may be approved. The admin asks for the scans from
`/skills` too: "Scan waiting copies" in the header, and "Scan" / "Scan again" on a pending copy.

Each skill is also tagged by the `skill-tagger` worker (its own image and service, on the
`skill-topics` queue: see `infra/skill-tagger/README.md`): an embedding model reads it once, and a
regression fitted on the tags set by hand (a seed of 224 skills, and the tags the admin sets on a
skill's sheet) picks its tags. A tag the admin sets replaces the tagger's at once, and the tagger
learns from it at its next run, queued right away.

#### The Skills screen

`/skills` in the web app shows the whole catalog as a live dashboard: key figures with their
trend, installs and catalog growth at each weekly search, the audit and topic breakdowns, the
skills gaining installs, and a ranked list (search, topic, diagram, status and audit filters with
counts, sort by installs, trending, newest or name, pages) whose state is in the URL. A row opens
the skill's sheet: source, licence, audits, why it is not suggested, installs at each search.

| Route | What |
| --- | --- |
| `GET /skills` | The catalog filtered (`search`, `topic`, `diagramKind`, `state`, `risk`; a filter given several times matches any of its values), sorted (`sort=installs\|trending\|newest\|name`) and paginated, with `facets`: each filter's counts under the other filters |
| `GET /skills/stats` | Totals, the last 26 search runs (skills returned, installs, new, eligible), audit and topic breakdowns, top gainers |
| `GET /skills/:slug` | One skill with its run history and the reason it is not suggested |
| `GET /skills/events` | Server-Sent Events: `catalog.refreshed` after a search, `catalog.updated` after a skill is blocked, synced or a copy scanned |
| `POST /admin/skills/refresh` | Admin: queue the search now (409 while one asked earlier has not ended) |
| `PATCH /admin/skills/:slug` | Admin: `{ blocked, reason? }`, stop suggesting a skill or suggest it again |
| `POST /admin/skill-versions` | Admin: `{ slug }`, queue one skill's sync (audits, pin, copy) |
| `POST /admin/skill-versions/scans` | Admin: queue a scan of every pending copy without a verdict; answers how many |
| `POST /admin/skill-versions/:id/scan` | Admin: queue a scan of one pending copy, again when it has a verdict |

The four `GET` routes take the session or an API key with `read`; the admin routes take the default account's session and answer 404 to anyone else. A skill's `state` is `suggested`, `catalogued`
or `blocked`; its `risk` is its worst skills.sh audit (`none` without any). Live updates cross
processes through Redis pub/sub (channel `skills:catalog`): the job and the commands publish, the
HTTP server holds one subscription and pushes to every open stream; the screen then reloads its
queries. Behind a proxy, keep `/skills/events` unbuffered (the response sets `X-Accel-Buffering: no`).

#### Rule proposals with the user's own LLM (bring your own key)

Each account saves at most one key per provider kind: `PUT /llm/api-keys/:kind` `{ apiKey,
baseUrl? }` stores it in `llm_api_keys` only after a successful test call with it, sealed by the
dedicated `llmKeys` encrypter (`LLM_KEYS_ENCRYPTION_KEYS`, never `APP_KEY`) and bound to the
account; `DELETE /llm/api-keys/:kind` removes it. A key is never returned (the routes answer its
hint, origin and date), logged, traced or put in a job's data. The browser keeps only the provider
`{ kind, model }` and sends it with each call; the key, and the server address of a kind that
takes one, are read from the saved row. The calls live in `packages/llm` (Vercel AI SDK, structured output);
the routes accept the session only (an API key gets 401) and share a budget of 10 calls a
minute per user (`llmThrottle`).

- `POST /llm/test` makes one tiny call ("Reply with OK.", 5 output tokens, 15 s) and answers
  `{ ok: true, latencyMs }` or `{ ok: false, reason }`, with `reason` one of `unauthorized`,
  `model_not_found`, `unreachable`, `timeout`, `rate_limited`, `subscription_expired`, `unknown`.
- `POST /agent-configs/:id/proposals` (`from: 'diagrams' | 'feedback'`, required) sends the
  project's diagrams or the pasted review feedback, the sections and the lines already rendered
  or accepted to the model (`truncated` says when the input was cut). It answers
  `{ proposals: [{ section, text, basedOn }], truncated }` after dropping unknown sections and
  duplicates and cleaning the text (one line, no HTML, no marker). Nothing is stored: the owner
  accepts a proposal with `POST …/rules` and `source: 'llm'`.
- `POST /agent-configs/:id/research` (behind the `web-research` flag and `E2B_API_KEY`, 404
  without either) makes conventions from a resource found on the web. The request says what to
  look for and names the pages; the user's model reads them through two tools (`read_page`, `run`)
  that execute in an [E2B](https://github.com/e2b-dev/E2B) sandbox, one per research, killed when
  it ends. It answers its findings and the pages actually read; the screen then sends the findings
  to `POST …/imports` with `origin: 'research'`, and the owner accepts the proposals as for a
  file. Two requests on purpose: each stays under 80 seconds, below what a proxy such as
  Cloudflare allows. The model's key never reaches the sandbox, the research gets nothing of the
  configuration, and nothing is stored or logged but counts (a research launched from the
  assistant passes `conversation` to the import, which keeps the request, the rules proposed and
  the addresses of the pages read in that conversation, never a page or the findings). While it runs, `GET /agent-configs/:id/research` answers the addresses read and the commands
  run so far, which the screen asks again every second; they are removed when it ends. There is no search engine: the model
  starts from the addresses given and may follow their links. The Claude subscription runs one
  more slowly (its binary is launched once a step and never gets a tool: it names which of ours to
  run); the ChatGPT subscription cannot run one yet. The sandboxes are E2B Cloud's with `E2B_API_KEY` alone, or
  a self-hosted install's ([e2b-dev/runtime](https://github.com/e2b-dev/runtime), "Embed") with
  `E2B_API_URL` and `E2B_SANDBOX_URL` as well. `infra/e2b/` is that install, kept apart from the
  dev stack because it needs a Linux host with KVM and a kernel 6.8 or newer (on WSL2,
  `wsl --update`), reserves 4 GiB of memory and sets the host's kernel up (modules, sysctl, one
  iptables rule, files under `/etc`):

  ```bash
  docker compose -f infra/e2b/compose.yaml up -d --wait              # start; again after a reboot
  docker compose -f infra/e2b/compose.yaml exec ready cat /run/e2b/sdk.env   # the three E2B_* values for apps/api/.env
  docker compose -f infra/e2b/compose.yaml down                      # stop
  docker compose -f infra/e2b/compose.yaml down -v && \
    docker compose -f infra/e2b/compose.yaml --profile purge run --rm host-teardown   # undo everything
  ```

  Its services listen on this machine only by intent (one control port has no authentication):
  never run it on a host reachable from outside. Its sandbox logs (ClickHouse `sandbox_logs`) are
  kept 7 days, upstream's retention, and keep the names of a command's environment variables,
  never their values, and the length of what is sent on standard input, never its bytes; command
  lines (`cmd`, `args`) are kept as they are, so a value never goes in one.
- A provider failure answers 502 `{ error, reason }`, never the provider's own error. Everything
  else (manual rules, generations) works without a provider.
- Providers: `anthropic`, `openai`, `mistral` (fixed URLs, a key is required, a `baseUrl` is
  refused), `ollama` and `openai-compatible` (a `baseUrl` is required, the key is optional).
  A `baseUrl` is accepted only when its origin is listed in `LLM_ALLOWED_BASE_URLS`
  (comma-separated origins, empty by default), and redirects are never followed (422 otherwise).
- Only the configuration id, provider kind, model, duration, proposal count and failure reason
  are logged; `apiKey` fields are also redacted by the logger.
- Every model call made for a user uses that user's provider (a saved key or a connected
  subscription), never one the server picks; a queued job gets the kind and model with ids only
  and reads the credential when it runs.
- `GET /llm/providers` (session) tells the settings screen what it can offer: each kind with
  `requiresApiKey`, `takesBaseUrl` and a few model suggestions (from `packages/catalog`), and
  `allowedBaseUrls`, the origins of `LLM_ALLOWED_BASE_URLS`. Each kind also says how it
  authenticates (`auth`: `apiKey` or `subscription`) and whether it is `connected`.

On the web, Settings › « LLM provider » (`apps/web/src/llm/`) sets the provider: kind, model (a
suggestion or any typed name), server URL for `ollama` and `openai-compatible`, and key. The kind
and model stay in this browser (`llm-provider` in `localStorage`, `src/lib/llm-provider.ts`); the
key is saved to the account and only its hint is shown (a key found in the old browser entry is
offered for saving once, then dropped). Deleting the key stops calls with that provider until one
is saved again. Once a
provider is set, the rules card of the « Agent conventions » tab offers « Propose rules »: a side
panel waits for the model (agent plan), then lists each proposal with its section and the answer
it comes from, to accept, edit then accept, or ignore one by one (coreloom-ui's `SuggestionList`).

#### LLM subscriptions (ChatGPT, Claude)

Instead of a key, each account can connect its own subscription: `openai-codex` (ChatGPT) and
`claude-code` (Claude). Each kind sits behind its feature flag (`llm-subscription-chatgpt`,
`llm-subscription-claude`, off by default): while it is off for an account, the kind is missing
from `GET /llm/providers` and its routes answer 404. Once connected, `POST /llm/test` and the rule
proposals work exactly as with a key (same answers, same failure reasons, plus
`subscription_expired` when the connection is gone). The browser keeps only the kind and the model.

- **ChatGPT** (`app/llm-connections/`, `packages/llm/src/codex.ts`): OpenAI's device code.
  `POST /llm/connections/openai-codex/attempts` returns a code and OpenAI's page; the web app polls
  `GET …/attempts/:attemptId` (`pending`, `connected`, `expired`, `denied`). Attempts wait in Redis
  for 15 minutes, tied to their account (another account's attempt is a 404). The tokens are stored
  in `llm_connections`, sealed by the `llmKeys` encrypter (`LLM_KEYS_ENCRYPTION_KEYS`) and bound to
  their account like every stored LLM secret, so a ciphertext copied to another row never opens; refreshed
  under a row lock when they expire within a minute, and never returned, logged or traced. Changing
  those keys or a revoked grant disconnects the account. `DELETE /llm/connections/openai-codex` disconnects. The OAuth values come
  from Hermes Agent's source, which connects the same way (checked on 2026-11-09, see
  `CODEX_OAUTH`); calls name this product (`originator: coreloom-uml`).
- **Claude**: only the official, unmodified `claude` binary (Claude Code, pinned in the API image)
  signs in and calls Claude. Its state (the credentials and settings files of its configuration
  folder) is kept in the database, one row per account in `claude_code_states`, sealed by
  `llmKeys`. Each launch of the binary gets those files in a short-lived private folder under
  `CLAUDE_CODE_HOME` (mode 0700), writes back what it refreshed, and the folder is removed; the
  launches of one account run one at a time. `POST /llm/connections/claude-code/login` starts
  `claude auth login` in its own short-lived folder and returns the page it prints; the user pastes
  the code back to `POST …/login/code`, which hands it to the binary's stdin as is and saves the
  folder's files once the binary is signed in. A sign-in stops after 10 minutes, one per account at
  a time. `DELETE /llm/connections/claude-code` signs the binary out and drops the state, as does
  deleting the account. Calls run `claude -p` with no tools and no shell. Usage counts against the
  plan's monthly Agent SDK credit, then extra usage.
- A launch writes its files back only over the version of the row it read (`version`), so one that
  outlived its lock never overwrites a newer state and a subscription dropped meanwhile stays
  dropped; a file the binary was cut off writing (not JSON any more) keeps its saved content. The
  API keeps its launch folders in memory (`tmpfs` on `/data/claude`), so a crash leaves nothing on
  a disk.
- `node ace claude:import` (run at every start by `migrate` in the Compose stacks) moves the account
  folders from before (`CLAUDE_CODE_HOME/<user id>`) into the database and removes them, and purges
  the launch folders a dead process left. Run it with the API stopped (see the changeset for the
  deploy that introduces it). Sign-ins run in the API process, so keep a single API replica while
  Claude subscriptions are on.

### Security headers

`@adonisjs/shield` (`config/shield.ts`) adds `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff` and HSTS to every API response. CSP and
CSRF are deliberately left **off** on the API: it only serves JSON, and the
CSRF boundary is already the strict CORS origin allowlist plus the forced
`application/json` preflight (see the comments in `config/shield.ts` for when
to turn CSRF on). The SPA gets its own `Content-Security-Policy` and
hardening headers from nginx — see `apps/web/docker/nginx.conf.template`.

## Background jobs

Async work runs on a BullMQ queue (`@nemoventures/adonis-jobs`, Redis-backed).
Config: `apps/api/config/queue.ts` + `apps/api/config/redis.ts`; the connection
comes from `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD`.

```bash
# Scaffold a job — the file MUST keep its `_job.ts` suffix (the worker discovers
# jobs from app/**/*_job.ts). Move it under app/jobs/ and kebab-case the rest.
pnpm --filter @coreloom-uml/api exec node ace make:job send-welcome-email

# Run the worker (its own process — not started by `pnpm dev`)
pnpm --filter @coreloom-uml/api queue:work
```

A job is a `default`-exported class extending `Job<Data, Return>` with a
`process()` method; dispatch it with `SomeJob.dispatch(data)` from a
controller/service. `apps/api/app/jobs/example_job.ts` is the reference — copy
it.

**Transactional email already runs on the queue.** `apps/api/start/mail.ts`
registers a `mail.setMessenger` that turns every `mail.sendLater(...)` (email
verification, password reset) into a `SendMailJob` — compiled by
`@adonisjs/mail`, delivered by the worker, retried on SMTP failure, and
replayable from bull-board. Controllers are unchanged; keep new sends on
`sendLater`.

**bull-board** (`http://localhost:8082` in dev) inspects the queue — drill into
a job, retry or remove it, watch throughput. In staging it runs as its own
service behind HTTP basic auth (`BULLBOARD_USER` / `BULLBOARD_PASSWORD`) on the
domain from `SERVICE_FQDN_BULLBOARD_3000`; drop the service for tunnel-only
access. `@nemoventures/adonis-jobs` also bundles an in-app **QueueDash** UI
(`@nemoventures/adonis-jobs/ui/queuedash`) — not mounted here; wire its routes
behind `middleware.auth()` if you want it in-process.

## Deploying

> What follows is the image build recipe, the Coolify **staging** stack
> (continuous, not production-grade), and the Coolify **production** stack
> (release-gated — see [Production on Coolify](#production-on-coolify)).

Each app has a standalone multi-stage `Dockerfile`. Build from the
**monorepo root** (both need the pnpm workspace context to resolve
`@coreloom-uml/*` dependencies):

```bash
docker build -f apps/api/Dockerfile -t coreloom-uml-api .
docker build -f apps/web/Dockerfile -t coreloom-uml-web .
```

`coreloom-uml-api` runs the compiled server (`node --import ./instrumentation.js
bin/server.js`) and expects its environment variables (see
`apps/api/.env.example`) supplied at `docker run` time — never baked into the
image. Run migrations as a separate, dedicated step before starting new
containers:

```bash
docker run --rm --env-file apps/api/.env coreloom-uml-api node ace migration:run --force
```

`coreloom-uml-web` is a static build served by nginx. The API URL is **not**
baked in at build time — set `API_URL` (the bare API origin, e.g.
`https://api.example.com`) at `docker run` time and the container entrypoint
writes it into `/env.js`, which the SPA reads before it boots
(`apps/web/src/lib/client.ts`). The same image promotes across environments
with only a restart. `API_URL` also scopes the CSP `connect-src` in the
generated nginx config.

### Continuous deployment

`.github/workflows/deploy-staging.yml` calls a Coolify deploy webhook after
CI passes on `main` (or on manual `workflow_dispatch`); Coolify then rebuilds
and rolls the staging stack. It is a no-op until two repository secrets are
set — `COOLIFY_WEBHOOK_URL` and `COOLIFY_WEBHOOK_TOKEN` — so a fresh clone
stays green. Create the webhook on the Coolify Docker Compose resource and
paste its URL + an authorized API token into
**Settings → Secrets and variables → Actions**.

### Releases and production

Staging (above) redeploys on **every push to `main`**, unversioned — it is a
continuous preview, not a release. Releases are fully automated with
[Changesets](https://github.com/changesets/changesets) — see
`.changeset/README.md` for the complete picture; nobody bumps a version or
edits a changelog by hand. In short:

1. Every pull request adds a changeset (`pnpm changeset`, or
   `pnpm changeset add --empty` for a change with no user-facing effect) —
   `.github/workflows/require-changeset.yml` fails the PR otherwise.
2. Merging a PR pushes to `main`: staging redeploys immediately (above), and
   `.github/workflows/changesets.yml` opens or updates an auto-generated
   **"Version Packages" pull request** that applies every pending
   changeset's version bump to `apps/api` + `apps/web` (they version
   together — `fixed` in `.changeset/config.json`) and regenerates
   `apps/api/CHANGELOG.md` / `apps/web/CHANGELOG.md`.
3. **Merging that "Version Packages" PR is the release.** With no changesets
   left pending, `changesets.yml` runs `scripts/tag-release.mjs` instead,
   which tags the commit `vX.Y.Z` and pushes the tag. Then, if the
   repository secret `NPM_TOKEN` is set, `pnpm changeset publish` publishes
   `@coreloom-uml/cli`, the only public package, when its version is not on
   npm yet (it versions on its own, outside the `fixed` group); every other
   package is private.
4. The pushed tag runs **`.github/workflows/release.yml`** (reruns CI against
   the tagged commit, publishes a GitHub Release from the matching changelog
   sections), which on success runs **`.github/workflows/deploy-production.yml`**
   (calls a production Coolify deploy webhook — `COOLIFY_PRODUCTION_WEBHOOK_URL`
   / `COOLIFY_PRODUCTION_WEBHOOK_TOKEN`, no-op without both, same pattern as
   staging). Its `deploy` job declares `environment: production`, so a
   **manual approval gate** is one `production` environment + required
   reviewers away (**Settings → Environments**) if you ever want one — inert
   until configured.

A plain push to `main` never runs `release.yml` or `deploy-production.yml` —
only a pushed version tag does, and only `changesets.yml` pushes one.
`infra/docker-compose.production.yml` and the GHCR image build/push are both
in place (see [Production on Coolify](#production-on-coolify)); until the
Coolify production resource is created and the two secrets above are set,
`deploy-production.yml` still runs as a documented no-op — the
release/GitHub-Release half of the pipeline works today regardless.

### Observability (SigNoz)

The API ships OpenTelemetry tracing (`instrumentation.ts`, loaded via
`node --import`). It is **off** unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set,
so dev, tests and CI are untouched. Point it at a SigNoz OTLP endpoint to
turn it on:

```bash
# self-hosted collector
OTEL_EXPORTER_OTLP_ENDPOINT=http://signoz-otel-collector:4318
# SigNoz Cloud
OTEL_EXPORTER_OTLP_ENDPOINT=https://ingest.<region>.signoz.cloud:443
OTEL_EXPORTER_OTLP_HEADERS=signoz-ingestion-key=<key>
OTEL_SERVICE_NAME=coreloom-uml-api
```

Auto-instrumentation covers HTTP, `pg`/Lucid and `pino` (log ↔ trace
correlation). Metrics and logs pipelines are still out — SigNoz derives RED
metrics from the spans.

On **staging**, SigNoz runs inside the Coolify stack (see below), and the `api`
service exports to `http://signoz-otel-collector:4318` over the Compose network
out of the box — no `OTEL_*` variable to set.

### Staging on Coolify

`infra/docker-compose.staging.yml` deploys the whole stack (Postgres, Redis,
one-shot migrations, API, the `queue:work` worker, web, `bull-board`, Mailpit,
and a bundled SigNoz — ClickHouse, ZooKeeper, the SigNoz app and its OTel
collector) as a single Coolify **Docker Compose** resource. It is a
click-through staging topology, not production: single instance, cookie-based
sessions, in-memory rate limiter, containerised Postgres, Mailpit instead of a
real SMTP provider.

> **Known risk, not fixed:** Coolify v4 (v4.7.9 at least) gives every service of a Docker Compose
> resource all of the resource's variables, so the workers that read untrusted content receive
> secrets they do not need. Read [`infra/coolify-environment.md`](infra/coolify-environment.md)
> before deploying this file or the production one.

1. In Coolify: **New Resource → Docker Compose**, connect this repo, set
   **Docker Compose Location** to `/infra/docker-compose.staging.yml`.
2. Paste the variables from `infra/.env.staging.example` into the resource's
   **Environment Variables** editor. `API_FQDN` / `WEB_FQDN` are subdomains
   under a wildcard already pointed at the Coolify host — Coolify provisions
   them, wires its proxy to the right container port and issues Let's Encrypt
   certificates. Generate a real `APP_KEY`. `E2B_API_KEY` is required (the
   stack does not start without it): everything that touches a repository's
   code or a web page runs in an E2B sandbox, on E2B Cloud or on a self-hosted
   install reachable from the stack (`E2B_API_URL`, `E2B_SANDBOX_URL`).
3. Publish the SigNoz dashboard by setting
   `SERVICE_FQDN_SIGNOZ_8080=https://signoz-staging-oratoria.drcode.fr` in the
   same **Environment Variables** editor (the `signoz` service carries the
   matching marker so Coolify knows to proxy container port 8080; a plain
   `expose` is not enough). The other SigNoz containers stay on the Compose
   network with no domain. SigNoz's ClickHouse/ZooKeeper add real memory
   pressure — give the staging host headroom (~4 GB). On first load, SigNoz
   asks you to create the admin account; until then the collector logs
   `cannot create agent without orgId` every 30s, which is expected.
4. Optionally publish **bull-board** the same way — set
   `SERVICE_FQDN_BULLBOARD_3000` and `BULLBOARD_USER` / `BULLBOARD_PASSWORD`
   (basic auth is the dashboard's only gate). Omit the `bull-board` service for
   tunnel-only access.
5. **Deploy.** On every deploy the `migrate` service runs
   `node ace migration:run --force` to completion before `api` and
   `queue-worker` start.

The API and SPA are served from different domains, so the compose file sets
`SESSION_COOKIE_SAME_SITE=none` + `SESSION_COOKIE_SECURE=true` (the browser
otherwise drops the session cookie on cross-site `fetch()`), and `DB_SSL=false`
because Postgres is only reachable on the internal Docker network. To harden
later, put the API behind the web domain on a `/api` path so the cookie can
go back to `SameSite=lax`.

### Production on Coolify

`infra/docker-compose.production.yml` deploys the app stack (Redis, one-shot
migrations, API, the `queue:work` worker, web, `bull-board`, and a dedicated
SigNoz — ClickHouse, ZooKeeper, the SigNoz app and its OTel collector) as a
second, independent Coolify **Docker Compose** resource on the same host as
staging. Two things differ from staging: Postgres is **not** a service in
this file — it's provisioned as its own Coolify **Database** (PostgreSQL)
resource, the only way to get Coolify's native scheduled backups to an S3
target — and the API/web images are pulled prebuilt from GHCR rather than
built on the host (see [Releases and production](#releases-and-production)).

> **Known risk, not fixed:** every service of this resource receives all of its variables on
> Coolify v4 (see [`infra/coolify-environment.md`](infra/coolify-environment.md)). The project is
> not deployed to production until it is dealt with.

1. **Create the Postgres resource first**: in Coolify, **New Resource →
   Database → PostgreSQL**, in the same project as the compose resource below
   so they share a private network. Open its **Backups** tab, point it at a
   dedicated S3-compatible bucket (kept separate from the object-storage
   bucket below) and set a schedule. Copy its host/port/user/password/
   database into the compose resource's environment variables (`DB_HOST`,
   `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_DATABASE`).
2. **New Resource → Docker Compose**, connect this repo, set **Docker
   Compose Location** to `/infra/docker-compose.production.yml`.
3. Paste the variables from `infra/.env.production.example` into the
   resource's **Environment Variables** editor — `API_FQDN` / `WEB_FQDN` are
   subdomains under a wildcard already pointed at the Coolify host. Attach
   those two domains to the `api` and `web` services in the resource's UI —
   that's what populates the Coolify-managed `SERVICE_URL_API` /
   `SERVICE_URL_WEB` vars the compose file actually reads (`FRONTEND_URL`,
   the SPA's `API_URL`); pasting `API_FQDN`/`WEB_FQDN` alone does nothing.
   `APP_KEY` is generated and held by Coolify automatically
   (`SERVICE_PASSWORD_64_APPKEY`) — no action needed there. Set `IMAGE_OWNER`
   to your GitHub org/user, lowercase (the GHCR image path Coolify pulls
   from).
4. **Make the GHCR images pullable**: either make the `coreloom-uml-api` /
   `coreloom-uml-web` packages public on GitHub, or add registry credentials
   for `ghcr.io` in Coolify (a GitHub PAT with `read:packages`) — a private
   package otherwise fails to pull.
5. Publish the dedicated SigNoz dashboard the same way as staging, with its
   own domain: `SERVICE_FQDN_SIGNOZ_8080=https://signoz.example.com`. It's a
   separate instance from staging's, so give the host headroom for a second
   ClickHouse/ZooKeeper (~4 GB).
6. Optionally publish **bull-board** the same way as staging
   (`SERVICE_FQDN_BULLBOARD_3000` + `BULLBOARD_USER` / `BULLBOARD_PASSWORD`).
7. **Deploy the Postgres resource, then the compose resource.** On every
   compose deploy the `migrate` service runs `node ace migration:run --force`
   to completion before `api` and `queue-worker` start.
8. **Error alerting**: once traces are flowing, open the dedicated SigNoz
   dashboard's Alerts section and add rules on the `api` service's error rate
   (5xx) and p95 latency, with a notification channel (email/Slack/webhook —
   SigNoz supports all three). There is no separate error-tracking service —
   this is the alerting layer on top of the traces already being collected.

Like staging, the API and SPA are served from different domains, so
`SESSION_COOKIE_SAME_SITE=none` + `SESSION_COOKIE_SECURE=true`, and
`DB_SSL=false` only holds if the Database resource shares this compose
resource's private network — set `DB_SSL=true` if it's reached over a public
endpoint instead. To harden later, put the API behind the web domain on a
`/api` path so the cookie can go back to `SameSite=lax`. Rate limiting still
runs on the in-memory `LIMITER_STORE` — correct for the single-instance
topology this stack assumes, revisit only if this ever moves to multiple API
replicas.

Deployment is triggered by `.github/workflows/deploy-production.yml` once a
version tag's release succeeds (see
[Releases and production](#releases-and-production)) — gate it behind a
manual approval by adding required reviewers to the GitHub `production`
environment (**Settings → Environments**).

## Differences from coreloom

| Coreloom | Coreloom UML | Why |
|---|---|---|
| Logto (self-hosted OIDC), `apps/login`, `apps/account` | Session-based auth built into `apps/api`, single `apps/web` app. Password reset and email verification (Logto's job in coreloom) are reimplemented directly with `@adonisjs/mail` — still via Mailpit locally, same as coreloom. The **user avatar** — Logto's responsibility in coreloom — is a plain `@adonisjs/drive`-backed `account` route here (`POST`/`GET`/`DELETE /account/avatar`). | Logto's Docker footprint (own DB schema, MinIO, admin console, two SPAs) is the single biggest thing between "clone" and "running MVP". The `auth` domain's public surface (guard name, `User` shape) stays close to what a Logto-backed `auth` domain would expose, so swapping the implementation later is localized to that domain. |
| Redis + BullMQ | **Back** — a BullMQ job queue via `@nemoventures/adonis-jobs` (`@adonisjs/redis` for the connection), a dedicated `queue:work` worker process, and a `bull-board` container to inspect / retry / remove jobs. `@adonisjs/limiter` and `@adonisjs/session` still run on in-memory/file stores — Redis is only wired to the queue. Transactional email runs on the queue: `apps/api/start/mail.ts` routes `mail.sendLater(...)` through a `SendMailJob` (`mail.setMessenger`), so verification / reset emails are retried and replayable. `apps/api/app/jobs/example_job.ts` is the copy-me reference. | A real MVP hits async work early (exports, webhooks, digests); an in-memory queue loses jobs on crash/deploy. BullMQ is the ecosystem with a good off-the-shelf dashboard. |
| OpenTelemetry + SigNoz | **Kept, traces only** — `instrumentation.ts` exports spans to SigNoz over OTLP, opt-in via `OTEL_EXPORTER_OTLP_ENDPOINT` (no-op when unset). Metrics/logs collector pipelines still dropped. | A `500` you cannot see is the thing that actually kills an MVP; traces (with `pino` correlation) cover that with one env var and no infra to run. Full metrics/logs pipelines still wait for traffic. |
| Traefik, multi-service `docker-compose.yml` | `infra/docker-compose.yml` with `postgres`, `redis`, `mailpit`, `minio` and `bull-board` | The only dependencies an MVP actually needs locally. |
| MinIO (part of coreloom's Logto footprint) | **Back as a standalone dev dependency** — a plain S3-compatible store for `@adonisjs/drive`, no Logto attached, wired end to end by the account **avatar upload** (`app/account/controllers/avatar-controller.ts`). One private bucket, created by a one-shot `minio-init`. Prod points `DRIVE_DISK=s3` at a real S3/R2/Spaces bucket; `DRIVE_DISK=fs` skips it entirely. | Object storage is a genuine MVP need (user-uploaded files) and `@adonisjs/drive` keeps the app code storage-agnostic, so swapping MinIO for managed S3 is one env change. |
| `packages/i18n` | **Dropped** — the front end follows coreloom-ui: `CoreloomI18nProvider` for component strings and the app's own `apps/web/src/messages.ts` (`en`/`fr`). | One design system, one i18n mechanism on the front. |
| Bouncer / per-resource RBAC policies | Dropped. Resource ownership is a flat `userId` check via `app/shared/authorization/assertOwner` (through `app/architectures/services/owned-architecture.ts`); a non-owned resource reads as a 404. No roles, no policy classes. | The `assertOwner` helper covers "a user may only touch their own rows", which is all an MVP needs. Add real RBAC back (`@adonisjs/bouncer` + policy classes, exactly as coreloom does it) once roles/permissions become a requirement. |
| Playwright e2e, Storybook | Storybook dropped (coreloom-ui has its own). Screen tests will be Playwright + axe, as in coreloom-ui — not written yet (see [Not yet included](#not-yet-included)). | |
| Changesets versioning | **Kept, repurposed** — mainly as the release-PR automation (the only package published is `@coreloom-uml/cli`, versioned on its own and published to npm when `NPM_TOKEN` exists): every PR adds a changeset, `apps/api` + `apps/web` version together (`fixed` in `.changeset/config.json`), and merging the auto-generated "Version Packages" PR tags and deploys to production. See [Releases and production](#releases-and-production). | An MVP with a real production environment needs *some* deliberate release boundary distinct from continuous staging deploys; Changesets' PR-based flow gives that without any hand-edited version bump or changelog. |
| Tuyau typed API client (`@tuyau/core`) | **Kept** — `apps/web` calls the API through the generated client (`apps/web/src/lib/client.ts`); no OpenAPI docs generation. The registry (`apps/api/.adonisjs/client/registry/`) is generated by an assembler hook on `node ace serve` and committed like a lockfile. | End-to-end type safety with a single source of truth (the Vine input validators + controller return types) beats hand-syncing a `fetch` wrapper against a separate schema package, even at this size. OpenAPI stays out until an external/non-TS consumer needs it. |
| `packages/contracts` (shared Zod schemas) | **Dropped** | Its only real job was supplying `apps/web`'s request/response types, which Tuyau now infers from the API; no runtime Zod validation was in use. Client-side form checks still come from `packages/auth-policy`. |
| `packages/auth-policy` | **Kept**, now consumed straight from TypeScript source (`exports` → `./src`, no `tsup` build); dropped from `apps/api`'s dependencies since only `apps/web` uses it | Small, dependency-free, and now directly useful (its `PASSWORD_POLICY.minLength` sets the password forms' minimum length) rather than only informing Logto's server-side policy. Coreloom builds it because its API consumes it as compiled JS; coreloom-uml's API doesn't consume it at all, so the build step is dead weight. |
| `packages/ui` | **Dropped** — every component comes from the coreloom-ui shadcn registry, installed into `apps/web` | One design system on the front, with its own rules (`apps/web/AGENTS.md`). |

## Forward-compatibility notes

- The `auth` domain's public surface (guard name `web`, `User` model
  columns `id`/`fullName`/`email`) is kept close to what coreloom's
  Logto-backed `auth` domain exposes, so a future move to Logto is a
  swap of the guard implementation, not a rewrite of callers.
- Any new domain follows coreloom's `app/<domain>/{controllers,validators,
  middleware,models}` shape, so it can be copied into coreloom's `apps/api`
  directly. `app/architectures/` is the worked reference for a user-owned
  resource — Lucid model + migration, Vine `*-input`/`*-output`, serializer,
  RESTful controller, routes, functional specs. It leans on two cross-cutting helpers meant for reuse:
  `app/shared/pagination/` (list endpoints return `{ data, meta }`, `perPage`
  capped) and `app/shared/authorization/` (`assertOwner`). Copy the folder and
  rename for the next resource.
- `packages/config` and `packages/auth-policy` are vendored
  copies of coreloom's, not forks — if one needs to change, consider making
  the change in coreloom first and re-copying it here. The only intentional
  divergence is packaging: they are renamed to the `@coreloom-uml/*` scope and
  `auth-policy` is consumed from source rather than a `tsup` build.

## Contributing

Issues and pull requests are welcome.

1. Fork the repo and create a branch off `main`.
2. Follow the conventions in [`AGENTS.md`](AGENTS.md) (naming, folder layout,
   English-only code/comments, pinned versions, etc.) — they're the actual
   style guide, not just AI-assistant instructions.
3. Before opening a PR: `pnpm lint`, `pnpm check-types` and `pnpm test` must
   pass locally (the same checks `ci.yml` runs).
4. Add a changeset (`pnpm changeset`, or `pnpm changeset add --empty` for a
   change with no user-facing effect) — required, see
   [Releases and production](#releases-and-production).
5. Open the PR against `main` with a clear description of the change and why.

## License

Released under the [MIT License](LICENSE).
