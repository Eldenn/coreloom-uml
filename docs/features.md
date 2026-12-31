# Features, in detail

The reference for what each part of Coreloom UML does, route by route. For an overview, see the
[README](../README.md).

## Overview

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
  `REGISTRATION_ENABLED=true`. With [Coreloom Auth](https://github.com/Eldenn/coreloom-auth)
  (`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`), people sign in with their Coreloom account
  instead: no password is kept here, signing out closes the other Coreloom apps, and the admin is the
  first person who signs in, or the owner of the default account when there is one.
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
  of the project. At most 500 requirements and 100 decisions per project; a prompt carries those
  that fit, the `must` ones first, and says how many were left out. These routes call no model.
  Behind the `design-records` feature flag, off by default; session only.
  **Design review**: `GET /projects/:id/design-review` says, with no model, what the records say
  against themselves (a `must` requirement no accepted decision serves, an accepted decision that
  names no diagram, a superseded one still named, a part its view no longer has);
  `POST /architectures/:id/design-review` has the owner's model read the architecture's views
  against the requirements and decisions, and stores its findings (`PATCH /design-findings/:id`
  marks one done or dismissed).
  **Design tab**: four views, each with its address (requirements, decisions, rules to sort,
  review), with a search, filters and a side sheet per record.
  **Rules found in the code**: with `requirement-verdicts`, `code-maps` and `code-graph`, a run of
  the owner's model reads business modules and stores the rules no requirement states, up to 500
  waiting per project. `POST /projects/:id/code-rule-proposals/accept` and `/delete` take the ids of
  1 to 500 of them: accepted, they become requirements linked to their code, all or none (409 when
  the project has no room for all).
  **Verdicts**: `POST /projects/:id/verdict-runs` judges the requirements with no current verdict;
  `scope: "all"` judges the others again too, `requirementIds` only those named. A verdict becomes
  stale, so judged again by default, when the code it read changes in a new map, or when its
  requirement's statement, measure or confirmed links change.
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
- **Outbound webhooks.** Behind `architecture-agents`, a project's settings hold up to five URLs
  (`/projects/:id/webhooks`, session only) told by a signed POST when a coding agent proposes a
  decision (`decision.proposed`) or the owner keeps or dismisses one (`decision.reviewed`), and
  when a proposal of changes to the architecture model is stored (`proposal.created`) or settled
  (`proposal.settled`, its id and how many operations stand where). The body holds
  ids, counts, enums and a link to the project only. Each call carries `X-Coreloom-Event`,
  `X-Coreloom-Delivery`, `X-Coreloom-Timestamp` and `X-Coreloom-Signature`
  (`sha256=` + the HMAC-SHA256 of `<timestamp>.<body>` with the endpoint's secret, shown once at
  creation and regeneration, sealed by `WEBHOOK_SECRETS_ENCRYPTION_KEYS`). `DeliverWebhookJob`
  (queue `webhooks`) tries six times with exponential backoff, ten seconds a call, never follows a
  redirect, refuses private and reserved addresses (checked again before every call, the
  connection made to the address checked) and reads four kilobytes of the answer at most, never
  kept. An endpoint is disabled after 20 deliveries in a row that failed. The delivery log (Test,
  Resend) is kept 30 days.
- **Architecture proposals.** Behind `architecture-agents` and `architecture-model`, changes to a
  project's architecture model proposed by a coding agent (through MCP, next) or by the drift of a
  code map (later) wait in their own tables, never in the model: a batch of operations (create,
  update or deprecate an element; create, update or remove a relation; add an element to a view
  or remove it from one), checked against the model when it is stored, without what would change
  nothing, what already waits and what the owner refused. The owner reviews one operation at a
  time, with the session only (`GET /projects/:id/proposals`, `GET /projects/:id/proposals/count`,
  `GET /proposals/:id`, `POST /proposal-items/:id/accept`, `…/reject`, `PATCH /proposal-items/:id`
  for the texts, `…/propose-again`, `POST /proposals/:id/reject-rest`; no "accept all"): an accept
  waits for what the operation needs, turns it `stale` when its target changed since, and writes
  the model and the view as a hand edit would; a refusal takes what needs it along and keeps the
  same operation out of later batches until "Propose again" (an update that only sends texts, only
  while its target is unchanged). An agent never deletes an element,
  changes a key or relabels a relation. At most ten agents' proposals wait per project, 200 ended
  ones are kept.
- **When agents propose.** With both flags on for the owner, the generated AGENTS.md of a
  project's agent conventions that hold the built-in Coreloom UML tool tells the coding agent, in
  its `Architecture` section, that if its Coreloom UML server lists `propose_architecture_change`
  (its key has the `write` ability) it calls it (after reading the model with `get_model`) before
  opening a pull request that adds, removes or rewires a service, a module, a data store or an
  external system, and never repeats what `list_architecture_proposals` shows as waiting or
  refused. With a `read` key, the rule asks nothing of the agent. With either flag off, or without
  the tool, the files are the bytes they were.

The business rules (RM-xx, referenced in the code) are in the scoping document. The monorepo comes
from [lightloom](https://github.com/eldenn/lightloom) (itself [coreloom](https://github.com/eldenn/coreloom)
stripped down); the whole front end is built with [coreloom-ui](https://github.com/eldenn/coreloom-ui).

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

## API keys

Scripts and agents reach the projects and architectures API with an API key instead of a
session: `Authorization: Bearer clu_…`. Keys are created, listed and revoked
from the Settings page (`/account/api-tokens`, session only — a key cannot
manage keys). They use `@adonisjs/auth`'s access tokens guard (`api`), stored
hashed in `auth_access_tokens`; the secret is shown once, at creation.

- Each key is named, has a `read` and/or `write` ability, and expires after
  1 to 365 days or never. `GET` needs `read`, every other method `write`
  (403 otherwise). A key with the `secrets` ability (given alone, never with
  another) reads the values of the agent tools' variables and nothing else: it
  is the CLI's key for `coreloom-uml mcp run`. A key with the `github` ability,
  alone too, is never made here but by a GitHub login (see **Agents** below):
  the list shows its project and repository.
- Only the `/projects`, `/agent-configs`, `/architectures`, `/rule-packs`, `/role-presets`,
  `/code-maps`, `/code-map-suggestions` and `GET /skills…` routes, and `/mcp`, accept a key
  (`middleware.auth({ guards: ['web', 'api'] })` + `middleware.tokenAbility()`).
- A key cannot `force` a diagram save: on a version conflict it gets the 409
  and must reload the latest version.
- Each key is limited to 120 requests per minute (`apiTokenThrottle`); an
  account holds 20 keys at most. Both are in `app/api-tokens/constants`.

## Feature flags

Some features are behind a flag, declared in `packages/feature-flags` and off by default. The
default account (`DEFAULT_ACCOUNT_EMAIL`) is the instance's admin: it alone sees the **Feature
flags** screen, where it turns a flag on or off, rolls it out to a share of accounts, or targets
accounts by email or id, and reads who changed what. The API enforces each flag (a route behind an
off flag answers 404); everyone else reads their evaluated flags from `GET /features`. With no
default account configured, nobody can change the flags and they keep their stored state.

## Code maps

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
labelled with the Git remote, branch and commit (see the [CLI README](../apps/cli/README.md), which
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

### GitHub App (private repositories, pushes)

With a GitHub App set up, the server also reads the **private repositories** a user installed the
App on, and a project can **follow** one: each push on its branch reads it into a new map.

- **Connecting.** The "From GitHub" card opens GitHub's page to install the App (choosing its
  repositories), then GitHub's authorization page; `/github/callback` posts GitHub's `code` to
  `POST /github/connection` with the `state` it was given (encrypted, bound to the user, 10
  minutes). The API trades the code for a user token, lists the repositories the user reaches
  through the App's installations (`GET /user/installations/:id/repositories`), revokes the token
  and keeps only that list (`github_repository_grants`). Nothing else is stored by this
  connection: no user token, no installation token.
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
- **Another App.** A grant and an agents' authorization name the App they were obtained through
  (`app_id`). When the App changes, through the variables too, those of the former one read as
  absent: public repositories are read without a token, private ones are not, and each user connects
  again. A former authorization is never sent to GitHub, not even to revoke it: its owner removes
  the former App there. A row without `app_id` (written before it was kept) counts as the current
  App's.
- **Agents.** Behind `agent-github` and `agent-tools`, `GET|POST|DELETE /github/agent-connection`
  (session only) is a separate connection, and the only one whose user token is kept. While either
  flag is off, connecting answers 404, but `GET` and `DELETE` still show and end what is stored. Its
  token (8 hours) and refresh token (6 months) are sealed together with
  `AGENT_SECRETS_ENCRYPTION_KEYS`, bound to the account, in `github_user_tokens`: one row per account.
  Neither is ever answered or logged.
  - **Rights.** Write access to contents, issues and pull requests, read access to checks, Actions
    and metadata (`GITHUB_AGENT_PERMISSIONS`). An App created from the settings while `agent-github`
    is on for the admin asks for them; an older one is changed on GitHub (below). `GET` lists those
    an installation has not accepted in `missingPermissions`. When GitHub does not answer, it still
    describes the connection: `problem` says why, and `missingPermissions` is null.
  - **Refresh.** The token is refreshed five minutes before its end, when something needs it. A
    refresh token works once, so an account has one refresh at a time (a Redis lock, which holds no
    token), and the new pair is written only over the version that was read. When GitHub refuses the
    refresh token, the row and the agents' keys are deleted and the owner has to connect again.
    The same happens when GitHub's answer to a refresh is lost, or cannot be written to the database:
    the refresh token kept here is spent, so the next refresh is refused, the connection ends, the
    account's agent keys go with it, and the containers have to be signed in again (`pull`, or
    `login --github`).
  - **End.** Disconnecting, deleting the account and removing the App delete the row and the agents'
    keys, then revoke the whole authorization on GitHub, which is meant to stop the tokens already
    given out too. `DELETE` answers `{ revoked }`, false when GitHub did not confirm it: the owner
    then checks their authorized Apps there. A revocation made on GitHub (`github_app_authorization`)
    deletes the row, the keys and the code maps' grants, so disconnecting may end the code maps'
    connection too, if GitHub sends that event for it; an instance GitHub cannot reach learns of a
    revocation at the next refused refresh. Connecting the same GitHub account again keeps the keys,
    another account, or the same one through another App, deletes them. Turning a flag off gives no new token but ends nothing. With a
    flag off, or without `AGENT_SECRETS_ENCRYPTION_KEYS`, `GET` describes a stored connection
    (`available: false`, `problem: 'unavailable'`) without asking GitHub, and the settings still show
    the account and Disconnect. Without the keys, GitHub cannot be told (`revoked: false`).
- **Agents' keys.** `POST /cli/logins` with `github: { projectId }` asks for a key bound to one
  project and one repository. It has the `github` ability alone, lasts 90 days and opens one route,
  the one below. The owner approves it on `/cli/login` with a repository of that connection, checked
  with GitHub again, and the name and email its commits carry, which the CLI collects with the key
  and the server then forgets. The key and its `github_agent_keys` row (project, repository) are made
  together, only while the connection it was approved with is there; disconnecting or deleting the
  project deletes the key.
- **Agents' tokens.** `POST /github/agent-token` (no body) is the only route such a key opens, and
  the only one that answers a GitHub token: `{ token, expiresAt, repository }`, narrowed by GitHub to
  the key's repository and to the rights above, for 8 hours at most. What the project follows on
  GitHub changes nothing. `repository` is its current name, so a rename changes nothing else. It
  takes 60 requests a minute per account (429 past it), and logs each answer by ids only. It refuses
  with:
  - 401: the key expired or was revoked;
  - 403: a key without the `github` ability, one that no longer opens a repository, or plain HTTP
    (accepted only from `localhost` or a container on the same machine, `host.docker.internal`);
  - 404: a flag is off, or the project no longer follows conventions that hold the GitHub CLI;
  - 409: GitHub has to be connected, or connected again;
  - 422: GitHub does not confirm that the token is limited to that repository (removed from the App,
    or moved to another owner);
  - 502: GitHub does not answer;
  - 503: the App or `AGENT_SECRETS_ENCRYPTION_KEYS` is not set up, or GitHub refuses the App.

**Rules for whoever changes the agents' part:**

- Only `github-user-token.ts` seals, opens, refreshes or ends the owner's authorization. It lends the
  user token to one call to GitHub (`withUserToken`); nothing else reads it from the database.
- Of these tokens, only the narrowed one leaves the API, through `POST /github/agent-token` alone.
- No token goes in a log, a trace, an error, a job, Redis, an export or a generated file.
- `narrowUserToken` fails closed: when GitHub's answer does not confirm the rights, the end and the
  one repository, no token is given. Never fall back to the user token.
- The App never asks for `workflows`, so GitHub refuses a push that changes `.github/workflows`.
- How a command line tool is installed (address, version, SHA-256) is a constant of the catalog
  (`cli-tools.ts`), never an input nor a row: it runs as root before the firewall is up.

The simplest way to set it up is from the web app: **Settings → GitHub App → Create the GitHub
App** (admin account only, `code-maps` flag on). The browser posts a manifest to GitHub (GitHub's
"manifest flow": the settings below, filled in), the admin confirms the name there, and GitHub
comes back to `/github/app-created` with a `code`, which `POST /admin/github-app` trades for the
App's id, client id and secret, private key and webhook secret
(`POST /app-manifests/{code}/conversions`). They are stored in `github_app_registrations`,
encrypted with `APP_KEY`, and never answered or logged: `GET /admin/github-app` shows the App and a
link to its GitHub page. Creating it deletes every user's repositories, follows and agents'
connections left by a former App. `DELETE /admin/github-app` forgets it, with every user's repositories and
follows read through it, and ends their agents' connections; delete it on GitHub as well (its
settings link). The webhook URL is `<API_URL>/github/webhook` (set `API_URL` on the `api` service, the compose files do); when it is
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
| Repository permissions | Contents: Read-only (Metadata: Read-only comes with it); nothing else. For agents too, the rights listed below |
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

**An App made before `agent-github` was on** keeps its read-only rights: turning the flag on changes
nothing on GitHub. Its owner gives it the new ones there, then each installation accepts them:

1. In the App's settings (Settings → Developer settings → GitHub Apps → Edit), under **Permissions &
   events → Repository permissions**, set **Contents**, **Issues** and **Pull requests** to **Read
   and write**, **Checks** and **Actions** to **Read-only**, and save. Leave **Workflows** at **No
   access**.
2. Whoever installed the App accepts them on each installation (Settings → Applications → Installed
   GitHub Apps; for an organization, one of its owners, in the organization's settings). Until then
   the installation keeps its old rights, code maps go on, and the web app lists what is missing
   under **Settings → GitHub for your agents**.

The App's user tokens must expire: a connection for agents is refused (422) when GitHub gives no
refresh token.

## Agent conventions

An agent configuration (`app/agent-configs/`, tables `agent_configs`, `agent_config_ready_rules`,
`agent_config_rules`, `agent_config_generations`) belongs to the account. A
project follows one configuration at most (`projects.agent_config_id`) and any number of projects
can follow the same one, so one way of working is written once; none may follow it too. It has a name and holds the ready-made
rules accepted from the catalog, the owner's own rules, the owner's notes and the target tools.
Those are the source of truth; files only exist in its generations, rendered by
`renderAgentContext` from `packages/catalog`.

- `GET /rule-packs` serves the catalog: every pack, its groups (one per slot, `pick` `one` or
  `many`) and their ready-made rules with the lines they write, and `applied` on the rules that
  also produce a generated file besides AGENTS.md. The web app always shows the server's version.
- `GET /agent-configs` lists them (`?projectId=`, `?search=` on the name, paginated);
  `POST /agent-configs` creates one (`projectId` omitted or `null`: no project follows it yet; 409 when
  the project already follows one); `GET|PATCH|DELETE /agent-configs/:id` reads, updates (omitted
  fields are left as is) and deletes it, its projects staying without conventions;
  `PUT /projects/:id/agent-config` `{ agentConfigId }` makes a project follow a configuration in
  place of the one it has, or none (`null`), and deletes nothing;
  `PUT …/ready-rules/:slot` replaces the ready-made rules held for one group (`[]` removes
  them; checked with the catalog's `acceptedProblem`, 422 otherwise);
  `POST|PATCH|DELETE …/rules[/:ruleId]` manage the owner's own rules (50 at most, in any of the
  catalog's sections).
- `POST …/generations` renders the current state into immutable generations (files with their
  managed block and `blockHash`, recommendations), one for each project whose files are out of date
  or were never made, or for all of them when none is; the newest 50 of each project are kept.
  `GET …/generations` lists them (`?projectId=`). The CLI pulls a project's files from
  `GET /projects/:id/agent-config/generations/latest`, whichever configuration it follows, or a
  configuration's from `GET …/generations/latest`, which answers 409 with the projects when
  several follow it.
- The `Project` section of the files and the diagrams rule proposals can read come from the
  architectures of the project the files are for; outside a project, from the owner's architectures outside any project,
  with the configuration's name as the project's.
- Every read and write of the configuration returns `impacts`, one entry per project that follows
  it (or one with no project): that project's latest generation's inputs and
  the current state are both rendered with the current catalog and compared, giving `stale`, the
  changed slots and, per file, the changed sections (`null` before the first generation).
- `revision` goes up on every change to the ready-made rules held, the owner's rules, notes or
  targets. A held rule the catalog no longer has is left out of every read and render.
- No input may contain the `coreloom-uml:` marker prefix (422).

On the web, the « Agent conventions » page (`/agent-configs`, in the sidebar and ⌘K) lists every
configuration with the projects that follow it, if any, and creates one with or without a project;
each has its own page (`/agent-configs/:id`), where it can be renamed, and whose « Projects »
section adds a project, removes one and shows where the files of each stand. A project page's
« Agent conventions » tab shows the configuration the project follows and with whom it shares it,
and changes or removes it; a project without one picks an existing configuration or creates one. Both (`apps/web/src/agent-configs/`) walk through it: choose the target tools, browse the ready-made rules by pack (search, « Applied »
and « Held » filters) and accept them one by one, each change saved at once, write or accept
other rules, generate, then read the files, their
changes since the previous generation and the recommendations, and copy the CLI command that
installs them. When the project's `impact.stale` is true the tab shows a « To regenerate » badge and lists what a
new generation would change.

The CLI (`apps/cli`, published as `@coreloom-uml/cli`, see its
[README](../apps/cli/README.md)) writes the latest generation into a repository:
`npx @coreloom-uml/cli pull --api-url <url> --config <id>`, authenticated by an API key (`read`
is enough) from `CORELOOM_UML_API_KEY` or `coreloom-uml config set-key`. It only rewrites the
managed block between the `coreloom-uml:begin` / `coreloom-uml:end` markers, records what it wrote
in `.coreloom-uml.json` (no secret), and stops (exit code 2) rather than overwrite a block edited by
hand. `status` compares the local blocks with that manifest. It is a single ESM file bundled by
tsup with the catalog inside; its tests (Vitest) run against a fixture HTTP server.

Besides the tools' own files, a generation renders the gates that enforce what a tool cannot by
itself: Git hooks in `.githooks/`, a GitHub Actions workflow (rule `git.ci-workflow`; it sends the
API key only to `API_URL`, or to the `CORELOOM_UML_API_URL` repository variable when that is not a
public https address, and never to the address the committed manifest names), a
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
every generation writes it into each target's MCP settings. The second built-in tool, `{ builtin:
'github-cli' }`, is a command line tool: AGENTS.md names it, and the development container installs
it with the CLI that signs `gh` and Git in, unless the network rule is `none`; its firewall lets the
instance (`API_URL`) through on its port only, and refuses port 22 and the addresses of
`ssh.github.com`, so Git remotes use HTTPS. The container is only generated with the rule for a
sandboxed one. Creating it stops when `gh`'s package does not have the SHA-256 the catalog holds; it
starts, with a warning, when the instance does not answer. `gh` is a wrapper there, and Git has a
credential helper for `https://github.com` only: each asks the API for a token at every command and
writes none to disk. The key and the commit identity are kept in a Docker volume named after
the instance and the project (`coreloom-uml-github-<host>-<port>-<project id>`; one per container outside
any project), so a rebuild keeps the sign-in and every container of the project on the machine shares
it. `coreloom-uml pull` (0.5.0) fills that volume from the owner's machine: when it holds no key the
instance accepts, it opens the approval page, then writes the key through a throwaway container that
has no network and sees the volume only. It never does so for an instance only the manifest names, nor when
the files name the volume or address of another instance or project. A key opens one repository, so a
project with several has one of them signed in at a time. The agent can read the key and the tokens: what bounds it is one
repository, the App's rights (**Agents**, under the GitHub App) and revocation. Attaching it needs
`agent-github` on and `API_URL` set (422 otherwise; in development it defaults to `http://localhost:<PORT>`); configurations that hold it keep it when the flag goes off.
Command line tools come from a list in the catalog (`cli-tools.ts`), with their pinned installs, and
are never typed by the owner.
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
worker) are asked of the workspace assistant: it writes tasks for the configuration's rules (a
small repository, an instruction, what following and breaking the rule look like) and proposes a
plan, and accepting it runs each task once without the conventions and once with them, in E2B
sandboxes, paid with the owner's own provider. Every kind runs through our own harness, the model
being called from the worker so no credential enters a sandbox. After each trial the final state
of the repository is read in its sandbox, and the same model gives its opinion of the work. The
owner judges each trial on the run's page (task done, rule followed, or unusable); only those
verdicts count. The configuration's Tests tab charts them over time (`GET …/evals/trend`), with
the runs (`GET …/evals`, `GET …/evals/:runId`) and the kept tasks (`GET …/evals/tasks`). A run
spends at most its cap (5 US dollars unless the admin sets another; measured tokens times a dated
price table) and stops past its time limit. Every text of a trial is filtered for secrets before
it is stored; a match stores the trial as `leaked` with nothing of it and stops the run.

### Skills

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

### The Skills screen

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

### Rule proposals with the user's own LLM (bring your own key)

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
  iptables rule, files under `/etc`). Its `.env` (upstream's image and version pins) is not
  committed: fetch it once per checkout, from the commit named at the top of `compose.yaml`:

  ```bash
  curl -fsSL -o infra/e2b/.env \
    https://raw.githubusercontent.com/e2b-dev/runtime/391b22443460fb30432da889b44aa413478d5717/embed/compose/.env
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

### LLM subscriptions (ChatGPT, Claude)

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

## Security headers

`@adonisjs/shield` (`config/shield.ts`) adds `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff` and HSTS to every API response. CSP and
CSRF are deliberately left **off** on the API: it only serves JSON, and the
CSRF boundary is already the strict CORS origin allowlist plus the forced
`application/json` preflight (see the comments in `config/shield.ts` for when
to turn CSRF on). The SPA gets its own `Content-Security-Policy` and
hardening headers from nginx — see `apps/web/docker/nginx.conf.template`.
