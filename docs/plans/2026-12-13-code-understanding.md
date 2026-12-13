# Code understanding: an architecture graph from the code, and verdicts against the specification — plan (2026-12-13)

## Goal

The Code tab serves the developer who arrives on a project, and answers two questions on its
first screen:

1. **How is the code organised?** An interactive graph built from the code, with nothing drawn
   by hand: the system, then an application, then a module, opened in place.
2. **Does the code meet the specification?** One verdict per requirement, with the lines of code
   that justify it.

Conformance changes its object: it is measured against the requirements of the Design tab, no
longer against hand-drawn diagrams. The framing ("Cadrage : refonte de la compréhension du code",
2026-12-12, owner) took five decisions and a split into eleven pull requests; this plan does not
argue them again. It says what each PR holds, how it is checked, which flag hides it, which
AGENTS.md rule it changes (with the text, ready for the owner to paste), what the framing leaves
open, and where this plan disagrees.

## The five decisions (taken)

1. The specification is the Design tab's requirements, with a `functional` category, written in
   the app or extracted by the owner's model from a dropped document (Markdown, PDF) and accepted
   one by one.
2. Facts are extracted without a model (one extractor per framework); the model writes the texts
   (a sentence per module and per process, a readable name per process) and the verdicts, which
   need the source, read in an E2B sandbox.
3. The conformance of hand-drawn diagrams leaves the interface; its API stays for a while for the
   CI that uses it.
4. Extractors: AdonisJS first (this repository is the test bed), NestJS from the start, Express
   later.
5. The graph's side panel shows the source to the owner, read on demand in a sandbox at the
   map's commit, never stored. This changes a rule of AGENTS.md; the text is below and the owner
   validates it in PR 5.

## Two branches and their order

The graph (PR 0 to 5, plus the coreloom-ui PR) and the specification (PR 6 to 9) move in parallel.

```mermaid
graph LR
  P0[PR 0 format v2] --> P1[PR 1 AdonisJS extractor]
  P1 --> P2[PR 2 NestJS extractor]
  P0 --> P2
  P0 --> P3[PR 3 graph without a model]
  P1 --> P3
  P3 --> P4[PR 4 model texts]
  UI[coreloom-ui CodeGraph + colouring] --> P5[PR 5 new Code tab]
  P3 --> P5
  P4 --> P5
  P6[PR 6 functional requirements + import] --> P7[PR 7 verdicts]
  P3 --> P7
  P5 --> P8[PR 8 specification layer]
  P7 --> P8
  P7 --> P9[PR 9 check --requirements, MCP, retirement]
```

In words: 0 → 1 → 2 (2 needs 0 and 1); 3 needs 0 and 1; 4 needs 3; 5 needs UI, 3 and 4; 6 needs
nothing; 7 needs 3 and 6; 8 needs 5 and 7; 9 needs 7; UI needs nothing. PR 0, PR 6 and the UI PR
can start on the same day.

Tickets: PR 0 #218, PR 1 #219, PR 2 #220, PR 3 #221, PR 4 #222, PR 5 #223, PR 6 #224, PR 7 #225,
PR 8 #226, PR 9 #227, coreloom-ui PR #228.

## Flags

Each PR is behind a flag (`packages/feature-flags`, off by default, a key never reused). Three new
keys, so that the owner turns the graph and the verdicts on separately:

| Key | Covers | While off |
|---|---|---|
| `code-graph` (new, `FeatureFlagKey.CodeGraph`) | PR 1's extraction in the GitHub-import sandbox, PR 3's graph and its routes, PR 4's texts, PR 5's new Code tab and its code panel | imports run as today (graphify only), the graph routes answer 404, the old Code tab is shown |
| `requirement-extraction` (new, `FeatureFlagKey.RequirementExtraction`) | PR 6: the extraction of requirements from a document, and the `functional` choice in the web's requirement form | the extraction route answers 404; the form does not offer `functional` (the API accepts it whatever the flag: it is a value, like the categories the transfers carry) |
| `requirement-verdicts` (new, `FeatureFlagKey.RequirementVerdicts`) | PR 7's links and verdicts, PR 8's layer (with `code-graph`), PR 9's route and MCP tools | 404, tools not listed |

Every new route also sits behind the flag of its parent feature (`code-maps`, `design-records`),
as today. PR 0 needs no flag: it changes no screen, and a version 2 map is only produced behind
`code-graph` (the sandbox) or by a CLI version not yet published. The old Code tab stays, for an
account with `code-graph` off, until the owner turns the flag on for everyone.

## Where the new code lives (cross-cutting choices)

- **Extractors are a new package, `packages/code-extract`** (`@coreloom-uml/code-extract`, name
  to confirm in PR 1), not `packages/codemap`: AGENTS.md keeps `codemap` "zod only", and an
  extractor needs a TypeScript parser. It reads files given as text (a `FileSource` interface),
  never imports or runs the repository's code, and never touches a network. The CLI bundles it;
  the API image builds its bundle for the sandbox (PR 1); the API itself never runs it on the
  server ("the server never reads a repository").
- **Parser**: proposed `@babel/parser` `7.29.8` (MIT, pure JavaScript, about 2 MB unpacked, already
  in the lockfile as a transitive dependency; `typescript` and `decorators` plugins cover AdonisJS,
  NestJS and TypeORM). The alternative is the `typescript` 6 compiler API (bigger bundle, slower,
  but exact). PR 1 opens with a one-day spike on this repository and decides; the dependency is
  proposed to the owner, never added silently. Prisma's schema is read by a small hand-written
  reader (a line grammar), not a dependency.
- **The graph is derived, stored once per map**: PR 3 computes it with a pure function
  (`buildArchitectureGraph` in `packages/codemap`, same input same output) when a map becomes ready, and
  stores it as a second gzipped file beside the map in Drive (`code-graphs/<projectId>/<uuid>.json.gz`),
  deleted with the map. A map may hold `CODE_MAP_LIMITS.nodes` (100,000) nodes; the browser never
  receives the whole map: the API answers one level at a time (`CODE_GRAPH_LIMITS`, below).
- **Stable keys everywhere**: model texts (PR 4), requirement links (PR 7), layout positions (UI)
  are keyed by code keys, never by a map id, so they survive a new map.
- **A content hash per node** (`contentHash`, PR 0 format, computed by the extractor in PR 1): the
  sha256 of the node's own text (a file's bytes, a symbol's span). It is how PR 4 and PR 7 know
  what changed without storing source. graphify gives none, so nodes that only graphify knows get
  the hash of their file.

## PR 0 — code maps: format v2 with routes, tables, validators and modules

**Content.**
- `CODE_MAP_VERSION` 2 in `packages/codemap` (`READABLE_CODE_MAP_VERSIONS` = 1 and 2). New node
  kinds: `route` (with `route: { method, path }`), `table`, `column` (with an optional
  `column: { type, nullable }`), `validator`, `domain` (the business module), and, beyond the
  framing's list (see D1), `app`, `external` (an outside service the code calls) and `guard` (see
  O13). New edge kinds: `serves` (code → route), `reads` and `writes` (code → table or column),
  `validates` (validator → route, function or method), `guards` (guard → route, function or
  method) and `dispatches` (code → the job it queues); `parseCodeMap` checks their ends. A call to
  an outside service uses the existing `calls` edge.
- No `job` or `model` kind: a job stays the class, function or method with `entry: 'job'` (as in
  v1, so its key does not change), and a model stays a class that `references` its table and the
  models it relates to. A `validator` or a `guard` is its symbol's own node, keyed the same, so
  `diagram_code_links` stored on that symbol still hold.
- Keys (built by `routeKey`, `tableKey`, `columnKey`, `domainKey`, `appKey`, `externalKey`):
  `route:<scope> <METHOD> <path>`, `table:<scope> <name>`, `table:<scope> <name>.<column>`
  (the scope is the folder of the package that declares them, left out at the root, so two apps
  of a monorepo may both serve `GET /health`), `domain:<folder>`, `app:<folder>` (`app:.` at the
  root), `external:<name>`; files and symbols keep their v1 keys, and `module:<name>` stays the
  outside package (it is stored in `diagram_code_links`).
- An optional `contentHash` on every node (lower-case sha256, 64 hex characters): the hash of the
  node's own text, computed where the extractor runs (PR 1); `importGraphify` never sets it.
- `parseCodeMap` reads version 1 and version 2 and always answers a version 2 map: version 1 is
  upgraded in memory (`upgradeCodeMap`: no new kind, same keys), never refused and never
  rewritten in Drive; `readCodeMapFile` upgrades stored maps the same way. Every existing reader
  (`detectEntryPoints`, `matchDiagram`, `findUncoveredFlows`, `summary`, `outline`, `slice`,
  `drawingSource`) keeps answering the same on a v1 map and ignores the new kinds on a v2 one; a
  call out to an `external` is not followed by flows, outlines and slices.
- Default exclusions (`DEFAULT_EXCLUDED_PATHS`: tests, generated code, vendored folders, overridden
  with `exclude` and `include`) applied by `importGraphify`, with the edges of what they leave out
  and the outside packages only that code imports.
- Import aliases: graphify 0.9.108 already resolves the aliases it can (no `module:app` node in the
  coreloom-uml fixture); where it cannot, it keeps only the package root, so from `graph.json`
  alone the file can be found only when one file can be meant. `importAliasesFrom` (pure, given
  `tsconfig.json` `paths` and `package.json#imports` already read) builds the alias map, and
  `importGraphify`'s `aliases` option links such an import when one file can be meant, drops it
  otherwise, and never keeps an alias as an outside package. Reading those files (and following
  `extends`) is PR 1's job, in the CLI and the sandbox, where the files are.
- The API accepts a v2 upload (`POST /projects/:id/code-maps`); the published CLI (0.1.0, 0.2.0)
  keeps sending v1 and keeps working. A CLI built after PR 0 sends v2 maps (with the default
  exclusions): it must be published only once the API that reads v2 is deployed, or an older
  instance refuses its maps (422).

**Decision inside PR 0 (taken).** The business module is `domain` (keys `domain:<folder>`, the word
AGENTS.md uses for `app/<domain>/`); `module` keeps its v1 meaning.

**Acceptance criteria.**
- [ ] `parseCodeMap` accepts a v1 fixture and a v2 fixture; the v1 one comes back as v2 with the
  same nodes, keys and edges (unit test, `packages/codemap`).
- [ ] A v2 map with an unknown node kind, an edge to an unknown key or a `contentHash` that is not
  64 hex characters is refused with its problems (unit test).
- [ ] `detectEntryPoints`, `matchDiagram`, `findUncoveredFlows` give the same output on the v1
  fixture before and after the change (snapshot tests on the existing `fixtures/`).
- [ ] `importGraphify` on the coreloom-uml fixture leaves out `*.spec.ts`, `tests/`, `.adonisjs/`
  and `node_modules/` by default (unit test counts).
- [ ] `importAliasesFrom` builds the alias map from `package.json#imports` and `tsconfig.json`
  `paths`, and `importGraphify` with it links an unresolved import when one file can be meant and
  never keeps an alias as an outside package (unit tests).
- [ ] The functional suite of `app/code-maps/` passes unchanged (a v1 upload still works), and a
  stored v1 map reads back as v2 without being rewritten (`node ace test functional`).
- [ ] `pnpm --filter @coreloom-uml/cli test` passes.

**Depends on**: nothing. **Flag**: none (see Flags).

**AGENTS.md** (Code maps: `packages/codemap`): the text from "`@coreloom-uml/codemap` holds the
`CodeMap` format" to "keys nothing on graphify's ids." is replaced; the whole new text, ready to
paste, is in the pull request (#230). It names the v2 kinds, edges and keys, the v1 upgrade in
memory (`upgradeCodeMap`, `readCodeMapFile`), `toCodeMapV1` in `map push`, `contentHash` on
`HASHED_KINDS`, the default exclusions and the alias option.

## PR 1 — code maps: AdonisJS extractor in map push and in the GitHub import

**Content.**
- `packages/code-extract` with the generic pass (apps from the workspace manifests, business
  modules from `app/<domain>/` and the imports, outside services from known packages) and the
  AdonisJS reader: routes (`router.get/post/...`, groups, prefixes, `resource`), with verb, path
  and controller method; tables and columns from migrations (`schema.createTable`,
  `alterTable`); Lucid models and their relations; Vine validators (`vine.create`) and the
  status values they enumerate (`vine.enum`, `as const` objects they reference); jobs
  (`*_job.ts`); outbound calls the reader can name (`drive`, `mail`, `fetch` to a literal host,
  a queue's `dispatch`). It computes `contentHash` per node.
- Limits as named constants (`EXTRACT_LIMITS`: files read, bytes per file, total time), checked
  inside the extractor; a file past them is skipped and counted, never fails the map.
- `map push` runs it after graphify on the working directory and sends one v2 map.
- The GitHub import runs it in the import's sandbox, after `MAP`, as a new fixed line `EXTRACT`
  (no token, the sandbox cut off the network first with `isolate`), which reads graphify's
  `graph.json` and the clone and writes the v2 map gzipped beside the clone; only that file
  leaves. How the extractor gets into the sandbox is the open question of § "PR 1 and npm
  publication"; this plan recommends building it from the repository into the template.
- The repository template gains a pinned Node (version and sha256, like `EVAL_TEMPLATE.node`):
  the `base` template ships Node 20, past its end of life, and the CLI needs 22 or later.
- New `MAP_EXIT` codes for the extractor (`extractTimeout`, `extractFailed`); an extractor failure
  falls back to the graphify-only map (v1 content in v2 form) with a `failureReason` note,
  never a failed import.

**Acceptance criteria.**
- [ ] On a fixture copy of this repository's `apps/api` (in `packages/code-extract/fixtures/`),
  the extractor finds every route of `start/routes.ts` with verb, path and controller method
  (unit test comparing to a list generated from `node ace list:routes --json` once, committed).
- [ ] It finds the tables and columns of `database/migrations/` and the Lucid relations of the
  models (unit test).
- [ ] A hostile fixture (a file of 10 MB, a deeply nested expression, a symbolic link out of the
  repository, a `tsconfig.json` that `extends` an absolute path) is skipped or bounded within
  `EXTRACT_LIMITS` and never read outside the root (unit test, timed).
- [ ] `coreloom-uml map push --graph <fixture>` on the fixture sends a v2 map holding routes
  (CLI test against the fixture HTTP server).
- [ ] `tests/unit/assistant/repository-commands.spec.ts` runs `EXTRACT` with this machine's bash
  and Node on a fixture clone and reads a v2 map back.
- [ ] With `code-graph` on, `ImportGithubCodeMapJob` stores a v2 map (functional spec with
  `FakeMapSandboxes`); with it off, the job runs `CLONE` and `MAP` only, as today.
- [ ] One real import of this repository against a local E2B install (`infra/e2b/`) succeeds and
  its map holds the routes (manual check, noted in the PR).
- [ ] The extractor's bundle is free of any secret and any environment read (a test greps the
  built bundle for `process.env` reads other than `NODE_ENV`).

**Depends on**: PR 0. **Flag**: `code-graph` (the sandbox step); `map push` is not flagged (the
CLI cannot read flags) and ships when the owner releases a CLI version.

**AGENTS.md**, three changes.

(a) Code maps from GitHub, old → new:

> runs two fixed command lines of `repository-commands.ts` in it (`CLONE` with `REPO_DEPTH=1`,
> then `MAP`: graphify on the clone with `GRAPHIFY_BACKEND=none`, tree-sitter only, no model),
> reads back the gzipped `graph.json` `MAP` left beside the clone (`readFile`, size checked in the
> sandbox, again in the API, then inflated under `CODE_MAP_LIMITS.inflatedBytes`) and kills the
> sandbox in a `finally`. Only that graph leaves the sandbox: never a file of the repository, and
> no output of graphify.

→

> runs three fixed command lines of `repository-commands.ts` in it (`CLONE` with `REPO_DEPTH=1`;
> then, once the sandbox is cut off the network (`isolate`), `MAP`: graphify on the clone with
> `GRAPHIFY_BACKEND=none`, tree-sitter only, no model; then, with `code-graph` on for the map's
> owner, `EXTRACT`: our extractor (`packages/code-extract`) on the clone and graphify's graph,
> within `EXTRACT_LIMITS`, which parses files and never runs them), reads back the gzipped map the
> last line left beside the clone (`readFile`, size checked in the sandbox, again in the API, then
> inflated under `CODE_MAP_LIMITS.inflatedBytes` and checked by `parseCodeMap` or
> `importGraphify`) and kills the sandbox in a `finally`. Only that map leaves the sandbox: never
> a file of the repository, and no output of graphify or of the extractor. An `EXTRACT` that
> fails leaves the graphify map, with the reason in `failureReason`.

(b) Same rule, template sentence, old → new (recommended option; the npm option's text is in
§ "PR 1 and npm publication"):

> Repository sandboxes start from an E2B template of ours (`REPOSITORY_TEMPLATE`,
> `app/assistant/constants/repository.ts`: the install's `base` template plus graphify pinned to
> `GRAPHIFY_TESTED_VERSION`), [...] Its name carries the graphify version and `revision`:
> raising `GRAPHIFY_TESTED_VERSION` builds a new template at the next start, and any other change
> to the recipe needs `revision` raised.

→

> Repository sandboxes start from an E2B template of ours (`REPOSITORY_TEMPLATE`,
> `app/assistant/constants/repository.ts`: the install's `base` template plus graphify pinned to
> `GRAPHIFY_TESTED_VERSION`, Node pinned by version and sha256 in `REPOSITORY_TEMPLATE.node`, and
> the extractor's bundle, built from `packages/code-extract` with the API image and copied in by
> `ensureTemplate`; it holds our code and no secret), [...] Its name carries the graphify
> version, the first 12 hex characters of the bundle's sha256 and `revision`: raising
> `GRAPHIFY_TESTED_VERSION` or changing the extractor builds a new template at the next start,
> and any other change to the recipe needs `revision` raised.

(c) CLI: `apps/cli`, old → new:

> `@coreloom-uml/catalog` and `@coreloom-uml/codemap` (devDependencies) and zod are bundled in

→

> `@coreloom-uml/catalog`, `@coreloom-uml/codemap` and `@coreloom-uml/code-extract`
> (devDependencies), zod and the extractor's parser are bundled in

and

> turns the graph into a `CodeMap` with `importGraphify` on the machine and uploads only that

→

> turns the graph into a `CodeMap` with `importGraphify`, then runs the extractors of
> `@coreloom-uml/code-extract` on the working directory (parsing, never running, within
> `EXTRACT_LIMITS`), all on the machine, and uploads only that map

## PR 2 — code maps: NestJS extractor

**Content.** A NestJS reader in `packages/code-extract`: `@Controller(prefix)` and `@Get/@Post/...`
with their paths (global prefix from `main.ts` when it is a literal), TypeORM entities
(`@Entity`, `@Column`, relations) and Prisma's `schema.prisma` (models, fields, relations: this
also serves Express later), class-validator DTOs (`@IsString`, `@IsEnum` and the enum's values)
as validators, guards (`@UseGuards`) as `guard` nodes with `guards` edges (PR 0 added the kind,
see O13). Detection of the framework from
`package.json` dependencies; a repository holding both AdonisJS and NestJS apps runs each reader
on its own app.

**Acceptance criteria.**
- [ ] A NestJS fixture (a small public sample copied with its licence, or written for the test)
  yields its routes with verb, full path and controller method, its entities and columns, its
  DTOs and its guards (unit tests).
- [ ] A Prisma fixture yields tables, columns and relations (unit test).
- [ ] A repository with no known framework yields the generic level only and no error (unit test).
- [ ] The hostile-input tests of PR 1 run on the NestJS reader too.

**Depends on**: PR 0, PR 1. **Flag**: `code-graph` (through PR 1's step). **AGENTS.md**: the
Code maps rule gains one sentence after "a new framework convention for entry points comes with a
fixture case":

> Each framework reader of `packages/code-extract` (AdonisJS, NestJS today) comes with a fixture
> of that framework and the hostile-input tests; a repository whose framework no reader knows
> gets the generic level (apps, business modules from folders and imports, processes from
> `detectEntryPoints`).

## coreloom-ui PR — CodeGraph and syntax colouring in CodeViewer

**Content (in coreloom-ui, its own rules apply: registry item, stories, guide, size budget,
design-system card, Playwright and axe).**
- `CodeGraph` (`src/components/ui/code-graph.tsx`, registry item in `editors` since it pulls
  React Flow): React Flow (`@xyflow/react` 12.12.0, already in the stack) with nested,
  collapsible groups and aggregated edges (thickness by count), focus on a node's neighbours
  (callers, callees, tables read and written), the path between two chosen nodes, search (⌘K,
  through the existing `Command`), filters by kind, status layers (a badge per node and a
  whole-graph colouring, given as data), minimap, full screen, and a list view saying the same
  thing for accessibility. Shapes and icons per kind (route, job, module, entity, table,
  external service). Data in, events out: no fetching, no domain knowledge of Coreloom UML.
- Layout: hierarchical (layered) with ELK in a Web Worker, loaded only when the component
  mounts; stability through seeded positions (see D2): the component takes `previousPositions`
  (by node key) and emits `onLayout(positions)`, so the app keeps them.
- `CodeViewer`: syntax colouring through its existing `renderLine` hook, with `@lezer/highlight`
  and the CodeMirror language packages already in coreloom-ui's stack (see D3), as a helper
  `highlightLines(code, language)` that parses the whole text once and answers each line's
  tokens, so multi-line strings and comments stay right.

**Acceptance criteria.**
- [ ] Stories: empty, one app, three levels opened, a 2,000-node graph, focus, path, search,
  filters, status layer, list view, dark and light, fr / es / de (Storybook, Playwright specs and
  axe pass).
- [ ] Reference screenshots committed for each state.
- [ ] A graph laid out, one node added, laid out again with `previousPositions`: no other node
  moves more than a stated tolerance (unit test on the layout helper; tolerance a named constant).
- [ ] ELK runs in a worker: the main thread stays responsive while a 2,000-node graph is laid out
  (Playwright check of a long task budget).
- [ ] `pnpm registry:size --write` records the item's size; the ELK worker is a separate chunk.
- [ ] `CodeViewer` colours TypeScript, TSX, JSON, CSS, HTML, Markdown, Python and SQL, keeps line
  numbers, `highlight`, wrap and copy, and falls back to plain text for an unknown language
  (unit tests and stories).
- [ ] `THIRD_PARTY_NOTICES.md` and the registry item name `elkjs` and its licence (EPL-2.0 chosen
  among `EPL-2.0 OR GPL-3.0-or-later`).

**Depends on**: nothing. **Flag**: none in coreloom-ui; installed in `apps/web` by PR 5 with
`shadcn add @coreloom/code-graph`. **AGENTS.md** (coreloom-uml): none in this PR; the front-end
rule already says the component comes from the registry.

## PR 3 — code graph: system, applications, modules, processes, without a model

**Content.**
- `buildArchitectureGraph(map)` in `packages/codemap`, pure: the system level (apps, their stores and
  outside services; stores and services read from `external` nodes and from known outside
  packages, `KNOWN_PACKAGES`: `pg` → Postgres, `ioredis` → Redis, `@aws-sdk/client-s3` → object
  storage…), the application level (business modules, who depends on whom, each with its routes,
  jobs and tables), the module level (entities with fields, processes unrolled from a route or a
  job as an ordered tree of calls with helpers left out, links to code). On a v1 map or an unknown
  framework, the generic level (modules from folders and imports, processes from
  `detectEntryPoints`).
- Computed when a map becomes ready (upload or import) and stored as a second gzipped file in
  Drive (`code-graphs/<projectId>/<uuid>.json.gz`), deleted with the map, recomputed on read when
  missing (maps stored before PR 3).
- Routes: `GET /code-maps/:id/graph` (the system and application levels) and
  `GET /code-maps/:id/graph/nodes/:key` (one node opened: its children and edges), within
  `CODE_GRAPH_LIMITS` (nodes per answer, edges per answer, process depth). Read with an API token
  too (read only, no source).
- The "Code" architecture in UML (C4 context and containers, a component view per application),
  generated beside the graph for export, annotation and milestones. Where it lives is open (O12);
  the recommendation is one architecture per project marked as generated, its views updated in
  place on each new map (so links, decisions and milestones stay), with the editor saying that
  hand edits are replaced at the next map.

**Acceptance criteria.**
- [ ] On the coreloom-uml fixture: the system level shows `apps/api`, `apps/web`, `apps/cli`, the
  workers, Postgres, Redis, Drive and E2B (unit test).
- [ ] The application level of `apps/api` lists its domains (`code-maps`, `projects`,
  `architectures`, …) with their routes, jobs and tables (unit test on a few known ones).
- [ ] The process of `POST /projects/:id/code-maps` is an ordered tree from the controller method
  through the services, without helpers (unit test).
- [ ] Same map, same graph, byte for byte (unit test).
- [ ] The routes answer within `CODE_GRAPH_LIMITS` on a 100,000-node synthetic map in under a
  stated time (functional spec, timed).
- [ ] With `code-graph` off: 404 (functional spec).
- [ ] The generated UML architecture passes `checkDiagramValue` for every view (functional spec).

**Depends on**: PR 0, PR 1. **Flag**: `code-graph`.

**AGENTS.md**, new paragraph after "Code maps from GitHub":

> - **Code graph: `buildArchitectureGraph` (`packages/codemap/src/code-graph-levels.ts`).** The graph the
>   Code tab explores is computed from a map without a model: the system (apps, stores, outside
>   services, from `external` nodes and `KNOWN_PACKAGES`), each application (business modules and
>   their dependencies, routes, jobs, tables) and each module (entities, processes unrolled from a
>   route or a job, links to code); a version 1 map or an unknown framework gets the generic level.
>   Same map, same graph. It is computed once when a map becomes ready and stored as a gzipped
>   file beside the map (`code-graphs/<projectId>/<uuid>.json.gz`, deleted with it, recomputed when
>   missing), and answered one level at a time (`GET /code-maps/:id/graph`,
>   `GET /code-maps/:id/graph/nodes/:key`, within `CODE_GRAPH_LIMITS`), behind `code-graph`.
>   It holds what the map holds: names, paths, links and hashes, never source code. The "Code"
>   architecture generated beside it [text to complete once O12 is settled].

## PR 4 — code graph: model texts for modules and processes

**Content.**
- One sentence per module and per process, and a readable name per process ("Send a message to
  the assistant" rather than `AssistantMessagesController.store`), written by the owner's model
  (the caller's provider, `resolveCredential`), from the structure only: names, routes, tables,
  validators and the process tree, never the source (decision 2 does not require it for texts,
  and it keeps PR 4 out of the sandbox).
- Called from the browser, one request per batch of modules within `CODE_TEXT_LIMITS` (modules
  per request, so each fits in what the proxy allows one request, 100 s behind Cloudflare), like
  the per-diagram review today.
- Stored in `code_graph_texts` (project, code key, kind `module` or `process`, name, sentence,
  `origin` `model` or `owner`, the structural fingerprint it was written from), keyed by code key
  so they survive a new map; editable (`PATCH /code-graph-texts/:id`, which sets `origin: owner`);
  a text the owner edited is never overwritten by the model; only modules whose fingerprint
  changed are offered for a new pass.
- The fingerprint is the hash of the module's structure (its nodes' keys and `contentHash`es and
  its edges), computed by `buildArchitectureGraph`.

**Acceptance criteria.**
- [ ] A pass writes a name and a sentence for each module of the fixture graph with a fake model
  (functional spec, `LanguageModels` swapped).
- [ ] The prompt holds no source: a test asserts that nothing past names, paths and kinds is sent.
- [ ] A second map with one module changed offers only that module (functional spec).
- [ ] An owner's edit survives a new pass (functional spec).
- [ ] With `code-graph` off: 404. Without a provider: the screen says why (UI check).
- [ ] Nothing of the texts is logged (counts only), checked by a log capture in the spec.

**Depends on**: PR 3. **Flag**: `code-graph`.

**AGENTS.md**, new paragraph after the code graph one:

> - **Texts of the code graph: `app/code-graph/`.** A name and a sentence per business module and
>   per process, written by the owner's model (the caller's provider, through `resolveCredential`)
>   from the graph's structure only, never from source code; called from the browser in batches
>   within `CODE_TEXT_LIMITS`, so each request fits in what the proxy allows one. Stored in
>   `code_graph_texts` by code key (never by map), with the structural fingerprint they were
>   written from: a new pass is offered only where the fingerprint changed, and a text the owner
>   edited (`origin: owner`) is never overwritten. Behind `code-graph`. Nothing of a text is
>   logged; counts only.

## PR 5 — code tab: the graph, its side panel and the code of a node

**Content.**
- With `code-graph` on, the project's Code tab is the graph full screen (coreloom-ui `CodeGraph`),
  a side panel (`Sheet`) showing the selected node's sentence, routes, fields, links to code
  (`path:line`, a GitHub link at the commit) and its code (decision 5), and search. Positions are
  kept per project in the browser (`localStorage`, keyed by project and code key) and given back
  as `previousPositions`.
- The code panel's route (`GET /code-maps/:id/source`), under the exception below, which the
  owner validates in this PR before it merges.
- Removed from the interface (flag on): the views Map, Proposed diagrams, Undocumented processes,
  Diagrams (links) and Conformance review, and the review findings in the architecture editor
  (`useDiagramFindings`). Their API stays (decision 3) until PR 9's removal. Drawing a view from
  code stays possible through the workspace assistant (`answerFromCode`).
- Assistant actions on links and reviews (`set_diagram_code_links`, `resolve_review_finding`,
  `delete_code_review`, `list_diagram_code_links`, `read_code_conformance`) are no longer
  offered to an account with `code-graph` on (`available(user)`), since no screen shows what they
  change; they are deleted with the API in PR 9's removal.

**Acceptance criteria.**
- [ ] With `code-graph` on, the Code tab opens on the system level of the newest ready map and
  opens an application and a module in place (Playwright, with axe).
- [ ] With it off, the old tab is unchanged (Playwright).
- [ ] The source route: owner's session answers the text with `Cache-Control: no-store`; another
  account, an API token (even `write`), a share link and an MCP call get 404 (functional specs).
- [ ] A private repository: `stillGranted`/`canRead` asked first, the token given to `CLONE_AT`
  only and revoked in the `finally`, even when the read fails (functional spec with
  `FakeSourceSandboxes` and `GithubApi` swapped, asserting the order of calls).
- [ ] A range past `CODE_SOURCE_VIEW_LIMITS.lines`, a path that is not a file node of the map, a
  binary or too large file are refused or answered without text (functional specs).
- [ ] The log line of a read holds no path text and no content (log capture in the spec).
- [ ] Past `CODE_SOURCE_VIEW_LIMITS.perMinute`, 429 (functional spec).
- [ ] The owner has validated the AGENTS.md exception text (noted on the PR).

**Depends on**: UI, PR 3, PR 4. **Flag**: `code-graph`.

**AGENTS.md**: the decision 5 exception (next section), and, in the assistant actions rule, old →
new:

> Code maps and reviews (`code-map-actions.ts`, every action `available` only with `code-maps`):

→

> Code maps and reviews (`code-map-actions.ts`, every action `available` only with `code-maps`;
> those on links and reviews, `list_diagram_code_links`, `read_code_conformance`,
> `set_diagram_code_links`, `resolve_review_finding` and `delete_code_review`, only while
> `code-graph` is off, since the Code tab no longer shows what they change):

## Decision 5: the exception to "the source is never returned"

Today four rules say the source never leaves a sandbox for the browser: the Code maps rule ("The
source is never stored, logged, traced or returned, and a map still holds none"), the repository
sandbox part of the assistant actions rule ("never in a row, Drive, a log, a trace or an answer of
the API but the model's tool results and ... the answer to a command of the owner's own
terminal"), the code-review sentence ("each diagram of the review keeps what was read ... never
the code") and, for the import, "Only that graph leaves the sandbox". Only the first needs an
exception: the code panel uses a sandbox of its own (not a conversation's, not an import's) and
no review. The GitHub App rule names the readers that make a token; the panel is added to it.

**Code maps rule, old → new:**

> The source is never stored, logged, traced or returned, and a map still holds none.

→

> The source is never stored, logged, traced or returned, and a map still holds none; the code
> panel (next rule) is the one exception, and any other is the owner's decision, written here.

**New paragraph, after the Code maps rule:**

> - **The code panel: the one answer of the API that holds source code.** `GET /code-maps/:id/source`
>   (`code-map-source-controller.ts`, `viewSource` in `app/code-maps/services/code-source-view.ts`,
>   behind `code-maps` and `code-graph`, 404 while either is off) answers one text file of the
>   map's repository at the map's commit, whole or a range of its lines, to the owner of the map's
>   project and to no one else: the session only (an API token, whatever its abilities, gets 404),
>   never through the MCP server, a share link, an export, an assistant action, a tool result or
>   a prompt; this route sends nothing to a model. The path must be a file of that map
>   (`isRepoPath`, its key in the map; 404 otherwise) and a range at most
>   `CODE_SOURCE_VIEW_LIMITS.lines` lines. Each request reads it on demand as `readSource` does:
>   a `RepositorySandbox` of its own, the fixed lines `CLONE_AT` (the full commit id) and
>   `READ_FILE` (a text file, cut one byte past `GITHUB_SOURCE_LIMITS.fileBytes`: a larger or
>   binary one is answered as such, with no text), the sandbox killed in a `finally`. A private
>   repository's token follows the GitHub App rule unchanged: `stillGranted` and
>   `GithubApi.canRead` first, made by `repositoryToken` for the clone alone through
>   `writeCloneCredential`, revoked in a `finally`. A map without a repository or a commit, or
>   whose commit the clone does not reach, answers why (`SourceAbsence`) and no text. The answer
>   carries `Cache-Control: no-store` and no `ETag`; its text is never kept in a row, Drive,
>   Redis, a job, a cache, a log or a trace (the log line holds the map id, the line and byte
>   counts, the outcome and a duration, never the path or the text) and lives in the API only
>   while the response is written. At most `CODE_SOURCE_VIEW_LIMITS.perMinute` reads per user.
>   The web shows it in coreloom-ui's `CodeViewer` from a query that is never persisted
>   (`gcTime: 0`). A second answer of source code, a longer-lived sandbox for it, or another
>   reader (an agent, a share) is a new exception for the owner to decide.

**GitHub App rule, old → new:**

> `readSource` makes the same kind of token for one read (`repositoryToken`,
> `services/repository-token.ts`, shared with the job),

→

> `readSource` and `viewSource` (the code panel) make the same kind of token for one read
> (`repositoryToken`, `services/repository-token.ts`, shared with the job),

**Named limits** (`CODE_SOURCE_VIEW_LIMITS` in `app/code-maps/constants/code-map.ts`, values for
the owner to confirm): `lines: 500` (a range), whole files up to `GITHUB_SOURCE_LIMITS.fileBytes`
(512,000 bytes, already the rule for drawings), `perMinute: 20`, `sandboxTimeoutMs: 60_000`,
`cloneTimeoutMs: 30_000`.

**What this costs.** Each opening of a node's code starts a sandbox and fetches one commit: a few
seconds at best, up to `cloneTimeoutMs`. That is the price of "gone when the response is sent".
If it proves too slow, the next step (a sandbox per owner and map kept awake a few minutes, like a
conversation's) widens the exception and goes back to the owner.

## PR 6 — design: functional requirements and their extraction from a document

**Content (as built, see its pull request).**
- `RequirementCategory.Functional` (`functional`), with a migration that widens the column's check
  constraint (its down refuses while a functional requirement exists). The API accepts it whatever
  the flag (a value, like those the transfers carry); the web offers it in the requirement form only
  while `requirement-extraction` is on, or when the edited requirement already is functional.
- The deterministic review (`reviewDesign`) never reports a `functional` requirement as unserved by
  a decision, and the model design review (`designReviewSource`) leaves functional requirements
  out: they are served by code, which PR 7 checks.
- A requirement's statement and measure lose their control and format characters (zero-width, bidi
  overrides, BOM) in `statementInput` / `measureInput`, whatever writes them (form, transfers,
  accepted proposal).
- Extraction, behind the new flag `requirement-extraction` (with `design-records`):
  `POST /projects/:id/requirements/extractions`, session only, `llmThrottle`. The browser reads the
  file (Markdown as text, a PDF with `unpdf`, through `readDocumentText`, shared with the
  assistant's attachments), cuts it into parts within `REQUIREMENT_EXTRACTION_LIMITS` (15,000
  characters a part, 20 parts) and sends one part per request, so each request stays under the
  proxy's 100 seconds (an 85-second model timeout). One structured-output call with no tool, on the
  caller's provider (`resolveCredential`; every provider kind works, none needs a tool call). The
  document and its name are data in tagged blocks whose closing tags are broken; proposals are
  cleaned (`cleanRequirementProposals`): a category or priority not given, a passage not found in
  the part, shorter than `passageMinLength` or sharing no significant word with its statement, a
  duplicate within the part or of a stored statement, anything past `proposalsPerPart`. Nothing is
  stored or logged but counts; the answer holds the proposals, `dropped` and `remaining`.
- The web lists proposals as they come, each with its passage (plain text), and flags a statement
  holding a URL, an email address, a command or a path before it is accepted (security review: an
  accepted requirement is read by coding agents through the generated AGENTS.md and
  `list_requirements`). Accept goes through the existing create route; Dismiss stays in the
  browser. Nothing of the document is kept once the dialog closes.
- `REQUIREMENT_LIMITS.perProject` stays 100 (open point O7); the extraction answers `remaining`
  and the web disables Accept at 0.
- Transfers: `functional` flows through the shared field builders; an older file still reads, so
  `TRANSFER_VERSION` does not change (a newer file holding `functional` is refused by an older
  instance). The generated AGENTS.md does not carry the category, so its bytes and
  `CATALOG_VERSION` do not change.

**Acceptance criteria.**
- [ ] A `functional` requirement is created, updated, exported and imported (functional specs,
  `tests/functional/requirements/`, `tests/functional/transfers/`).
- [ ] The migration widens the constraint and its down refuses while a functional requirement
  exists (functional spec).
- [ ] `reviewDesign` does not report a `must` `functional` requirement as unserved, and
  `designReviewSource` leaves it out (unit and functional specs).
- [ ] The extraction route answers 404 with either flag off or for another account's project, 401
  to an API token, cleans a fake model's answer, and reduces a provider failure to
  `{ reason }` with 502 (functional spec `requirement-extractions.spec.ts`); nothing is stored.
- [ ] The cleaning drops invented, too short or unrelated passages, unknown categories and
  invisible characters (vitest, `packages/llm`).
- [ ] The web's cutter, merge across parts and risky-statement detection are tested (vitest,
  `apps/web/src/lib/requirement-extraction.test.ts`); the dialog is tried by hand on a Markdown and a
  PDF file (noted in the pull request: apps/web has no screen tests).

**Depends on**: nothing. **Flag**: `requirement-extraction` (and `design-records`).

**AGENTS.md** (Requirements and decisions; `packages/llm`): the whole new text of both rules is in
the pull request (#229), ready to paste. In short, old → new:

> requirements (one checkable sentence, a category, `must` or `should`, an optional measure)

→

> requirements (one checkable sentence, a category (`functional` for a behaviour the code must
> have, the others for a quality or a constraint of the architecture), `must` or `should`, an
> optional measure)

"These routes call no model." becomes "These routes call no model, but the two below." followed by
the extraction route's paragraph (flags, session only, one structured call with no tool, the
browser reading the file and sending parts within `REQUIREMENT_EXTRACTION_LIMITS`, the tagged data
blocks, what `cleanRequirementProposals` drops, nothing stored or logged, acceptance through the
create route, and the sentence on a proposal being a stranger's text that the screen shows with its
passage and flags before it is accepted); "(a `must` requirement no accepted decision serves," gains
"never a `functional` one, which code serves,"; "the project's requirements and its decisions still
standing" becomes "the project's requirements but the functional ones and its decisions still
standing"; and the `packages/llm` rule's "the connection test and the rule proposals" becomes "the
connection test, the rule proposals and the requirements proposed from a document".

## PR 7 — requirement verdicts: links to the graph and verdicts read in the source

**Content.**
- **Links requirement → code.** The owner's model, from the graph (routes, tables, validators,
  modules, processes and their texts; no source), proposes the nodes where a requirement lives;
  the owner confirms or dismisses each. Stored in `requirement_code_links` (requirement, code
  key, `state` proposed / confirmed / dismissed, the commit it was proposed at), by code key,
  never by map. A link targets a node, never a line (O9).
- **Verdicts.** One call of the owner's model per requirement, from the browser (each request
  under the proxy's 100 s), reading the source of the confirmed nodes in a repository sandbox
  (`readSource`'s way: `CLONE_AT`, `READ_FILE`, within `SOURCE_LIMITS`), answering `met`,
  `partial`, `not_met` or `undecidable`, a comment, what is missing for `partial`, and evidence
  (path, line range, at the commit). Evidence that names a line outside what was read is dropped
  (as `cleanDesignFindings` drops unknown names). Stored in `requirement_verdicts` (requirement,
  map, commit, verdict, comment, evidence as path and line numbers only, the `contentHash` of each
  node it read, provider and model). No source is stored: evidence is a pointer, shown with a
  GitHub link at the commit and, for the owner, through the code panel.
- **One sandbox per review session**, not per call (O8): opened by the first verdict of a
  session, cut off the network after the clone, kept awake `REQUIREMENT_REVIEW_LIMITS.idleMs`,
  killed after; the token only at the clone, never after.
- **Cost before launch.** The screen shows an estimate (requirements × tokens per requirement from
  the bytes to read, times the dated price table the convention tests use, `EVAL_PRICES`) and a
  cap; the server keeps a `requirement_reviews` row with the measured tokens and refuses the next
  call past the cap.
- **Only what changed.** On a new map, a requirement keeps its verdict (dated by its commit) when
  every confirmed node it read has the same `contentHash`; otherwise it is marked `stale` and
  offered for a new verdict. A node that disappeared marks its links `orphaned`.
- Verdicts reuse the finding shape of reviews (`FindingCard`, open / done / dismissed) for the
  owner's resolution.
- The deterministic review gains `unlinked_requirement`: a `must` `functional` requirement with no
  confirmed code link.

**Acceptance criteria.**
- [ ] Proposed links name only nodes of the map (a fake model naming an unknown key: dropped,
  functional spec).
- [ ] A verdict call with `FakeSourceSandboxes` stores the verdict, comment and evidence; evidence
  outside the lines read is dropped (functional spec).
- [ ] No row holds source text (a spec greps every new column after a review for a sentinel string
  planted in the fixture's source).
- [ ] A second map with one linked file changed marks only that requirement `stale` (functional
  spec).
- [ ] Past the cap, the next call answers 409 `cap_reached` and calls no model (functional spec).
- [ ] The sandbox of a session is cut off the network before the first read and receives no token
  after the clone (unit test on the session with a fake sandbox).
- [ ] With `requirement-verdicts` off: 404 (functional spec).

**Depends on**: PR 3, PR 6. **Flag**: `requirement-verdicts` (with `design-records` and
`code-maps`).

**AGENTS.md**, new paragraph after Requirements and decisions:

> - **Requirement verdicts: `app/requirement-verdicts/`.** Behind `requirement-verdicts` (with
>   `design-records` and `code-maps`, 404 otherwise). A requirement is linked to nodes of the code
>   graph by code key (`requirement_code_links`: proposed by the owner's model from the graph's
>   structure, never from source, then confirmed or dismissed by the owner; never a line, never a
>   map id). A verdict (`met`, `partial`, `not_met`, `undecidable`) is one call of the owner's model
>   per requirement, made from the browser so each fits in what the proxy allows one, reading the
>   source of the confirmed nodes in a repository sandbox the way `readSource` does, one sandbox
>   per review session (cut off the network after the clone, the token at the clone only, killed
>   after `REQUIREMENT_REVIEW_LIMITS.idleMs`). `requirement_verdicts` keeps the verdict, the comment
>   and the evidence as paths and line numbers at the map's commit, with the `contentHash` of each
>   node read: never source code; evidence naming lines that were not read is dropped. On a new map
>   a verdict stays while those hashes are unchanged, else it is `stale`. A review spends at most
>   its cap (`requirement_reviews`, priced with `EVAL_PRICES`), shown before launch. The source a
>   verdict read follows the Code maps rule: never stored, logged, traced or returned.

## PR 8 — code graph: the specification layer

**Content.**
- A requirements list beside the graph; clicking one highlights the nodes that implement it and
  the path between them, opens the graph to the right level and frames it; the side panel shows the
  evidence lines (through the code panel, owner only).
- A badge per node with the worst verdict of the requirements that touch it; the panel lists them.
- A whole-graph colouring by verdict, showing also the parts no requirement covers.
- Rules found in the code without a requirement, proposed for addition and accepted one by one
  through `createRequirement`. This plan does not produce them in PR 7's per-requirement pass (see
  D6): PR 8 adds its own pass, one call per business module, reading the module's validators,
  routes and jobs in the review session's sandbox, within the same cap.

**Acceptance criteria.**
- [ ] Clicking a requirement highlights its confirmed nodes and frames them (Playwright).
- [ ] A node touched by a `not_met` and a `met` requirement shows `not_met` (unit test on the
  aggregation).
- [ ] The colouring shows uncovered nodes in their own state (Playwright, with axe on colours and
  the list view's text).
- [ ] A proposed rule is stored only when accepted (functional spec).

**Depends on**: PR 5, PR 7. **Flag**: `requirement-verdicts` and `code-graph`.

**AGENTS.md**: the PR 7 paragraph gains one sentence:

> Rules the code applies that no requirement asks for are proposed by a pass of the owner's
> model per business module, in the same session and under the same cap, and become requirements
> only when the owner accepts them, one by one, through `createRequirement`.

## PR 9 — check --requirements, MCP requirement status, and the retirement of diagram conformance

**Content (two steps; the second is the owner's decision).**

Step 1, shipped together:
- `GET /projects/:id/requirements/status` (API token, `read`): each requirement with its latest
  verdict, commit, `stale` flag and evidence pointers.
- `coreloom-uml check --requirements` reads it and exits with a new code `RequirementsNotMet`
  (6) when a `must` requirement is `not_met` (and, with `--fail-on partial`, `partial`);
  `undecidable` never fails by default (`--fail-on-undecidable` opts in); `--require-current`
  fails on a `stale` verdict. `--json` as `check --conformance`.
- MCP: `list_requirement_status` (a project's requirements and verdicts) and
  `requirements_for_paths` (given file paths, the requirements whose confirmed nodes live there,
  so a coding agent reads the status of what it touches), listed with `requirement-verdicts`.
- `get_code_conformance` and `list_undocumented_processes`, and
  `GET /projects/:id/code-maps/conformance`, keep answering as today, with a deprecation signal.
- The catalog's MCP recommendation (`packages/catalog/src/targets/mcp.ts`, which names the old
  tools) and the web's CLI commands (`apps/web/src/lib/cli-commands.ts`) name the new ones;
  `CATALOG_VERSION` raised.
- "Undocumented processes" becomes nothing to report: processes are named and listed in their
  module (PR 3, PR 4). The MCP tool that replaces it for an agent is a read of the graph
  (`list_processes` by module), without the word "undocumented".

Step 2, the removal, its own PR once the owner agrees (see § PR 9 without breaking users).

**Acceptance criteria (step 1).**
- [ ] `check --requirements` exits 0, 6, or 1 on the matching fixture answers, and prints each
  requirement with its verdict (CLI tests against the fixture server).
- [ ] An undecidable `must` does not fail by default and fails with `--fail-on-undecidable` (CLI
  test).
- [ ] The two MCP tools answer only the caller's projects and are not listed with the flag off
  (functional specs).
- [ ] The old route answers its usual body plus `deprecation` and the `Deprecation`, `Sunset` and
  `Link` headers; the published CLI 0.2.0's parser accepts it (a CLI test feeds the new body to
  `fetchConformance` and expects the same exit code as before).
- [ ] The catalog test for the MCP recommendation names the new tools (`packages/catalog` tests).

**Depends on**: PR 7. **Flag**: `requirement-verdicts`.

**AGENTS.md**, CLI rule, new sentence after the `check --conformance` one:

> `check --requirements` (`src/check-requirements.ts`) reads `GET /projects/:id/requirements/status`
> and exits with 6 when a `must` requirement's latest verdict is `not_met` (`--fail-on partial`
> adds `partial`; an `undecidable` one fails only with `--fail-on-undecidable`, a `stale` one only
> with `--require-current`); it never sends code or calls a model. `check --conformance` is
> deprecated: the API answers it with a `deprecation` field and `Deprecation`/`Sunset` headers
> until the owner removes it.

MCP rule, old → new:

> `get_code_conformance` and `list_undocumented_processes` (`services/mcp-code-conformance.ts`,
> `CODE_MAP_TOOLS`) are only listed while the `code-maps` flag is on for the account too:

→

> `list_requirement_status` and `requirements_for_paths` (`services/mcp-requirements.ts`,
> `REQUIREMENT_TOOLS`) are listed while `requirement-verdicts` is on for the account: they read
> the stored verdicts, never compute one. `get_code_conformance` and `list_undocumented_processes`
> (`services/mcp-code-conformance.ts`, `CODE_MAP_TOOLS`), deprecated, their descriptions saying so
> and naming the replacement, are only listed while the `code-maps` flag is on for the account too:

## PR 1 and npm publication

The framing proposes to run the extractor in the GitHub-import sandbox from the published
`@coreloom-uml/cli`, frozen in the E2B template. Two ways, and a recommendation.

**Option N (the framing's): the published CLI in the template.** The template installs
`@coreloom-uml/cli@<version>` (exact) and `EXTRACT` runs `coreloom-uml map extract` (a new
subcommand writing a map to a file, no key, no network).
- When the agreement is asked: in PR 1, once the extractor and `map extract` pass their tests and
  the AdonisJS fixture is reviewed, and **before** the step that changes the template. What is
  published: `@coreloom-uml/cli` `0.3.0` (minor, through the changesets "version packages" PR the
  owner merges; `changesets.yml` publishes a version not yet on npm), holding `map push` with the
  extractor and `map extract`, bundling `@coreloom-uml/code-extract` and its parser; runtime
  dependencies unchanged (`citty`, `@clack/prompts`).
- Blocked until then: the template step and the sandbox half of PR 1, so PR 3 and everything after
  it work only on maps pushed by a local, unpublished CLI. Also: the API must ship PR 0 before
  CLI 0.3.0 is published, or an instance without PR 0 refuses its v2 maps (422).
- Template text for this option: "plus graphify pinned to `GRAPHIFY_TESTED_VERSION` and
  `@coreloom-uml/cli` pinned to `EXTRACTOR_CLI_VERSION`, whose name it carries".

**Option B (recommended): the extractor bundle built from the repository.** The API image's build
bundles `packages/code-extract` (tsup, one file for Node 22+) next to the API; `ensureTemplate`
copies it into the template (`Template().copy(...)`, present in `e2b` 2.64.0's builder; its
support on the self-hosted Embed install is to be checked in PR 1); the template's name carries
the bundle's hash. `map push` still runs the extractor from the CLI's own bundle.
- Why: no publication is needed to ship the server side; the sandbox's extractor is always the
  one of the API that reads its output (a published CLI and the API drift: the API would have to
  read every map format every CLI version ever wrote, from the sandbox too); it is still "our
  code, no secret" in the sandbox, which is the framing's own argument.
- Against: the template is rebuilt at each extractor change (a few minutes at the next start; a
  failure is logged and never stops the start, so imports fall back to graphify-only until it is
  built); one more artefact in the API image; the E2B file copy on Embed is unverified.
- The npm publication is still needed for users of `map push` to get the extractor, but it no
  longer blocks anything on the server; it happens when the owner merges the next CLI release.

This is the owner's decision since the framing names the published CLI; this plan recommends B. Asked before PR 1 starts.

## PR 9 without breaking users

**What the published CLI does today** (0.1.0 and 0.2.0 on npm both carry `check --conformance`;
read from `apps/cli/src/code-maps-api.ts` and `check-conformance.ts`):
- Extra fields in the body: accepted (`isConformanceReport` checks only the fields it reads); in
  `--json` mode they are copied into the printed object (`...report`), so a `deprecation` field
  reaches a CI that reads the JSON; in text mode nothing of it is printed.
- Headers: never read. A `Deprecation` or `Sunset` header is harmless and invisible to it.
- A non-2xx answer: 401, 403, 404, 409, 422, 429 have their own messages; any other status (410
  included) prints `The API answered <status>: <error.message>.` and exits 1 (`ExitCode.Error`).
- There is no way to make the published CLI print a warning in text mode on a 200 without lying in
  its data (a fake diagram or finding would also change `--json` consumers' counts): rejected.

**The path.**
1. Step 1 of PR 9 ships `check --requirements` (CLI 0.4.0 or the next minor) and the MCP
   requirement tools. From then, the old route and tools answer as before plus: the headers
   `Deprecation: @<unix time of step 1>` (RFC 9745), `Sunset: <date>` (RFC 8594) and
   `Link: <docs URL>; rel="deprecation"`, and a body field
   `deprecation: { message, replacement: "coreloom-uml check --requirements", sunset }`. The new
   CLI prints that message as a warning when it is present. The MCP tools' descriptions start
   with "Deprecated:" and name the replacement; their result carries the same `deprecation`
   object.
2. The API counts calls to the old route and tools per account (a count and a last date in one
   row, no content), and the project's Design tab shows the owner "Your CI still calls
   `check --conformance` (last call ...)", which is the only signal that reaches a text-mode user
   of the old CLI.
3. Removal is allowed when both hold: at least 90 days since step 1 shipped
   (`CONFORMANCE_DEPRECATION_DAYS`), and no call to the old route or tools for 30 days on the
   instance; then the owner decides it, as its own PR.
4. After removal, the route answers 410 Gone with
   `{ error: { message: "check --conformance was removed: use coreloom-uml check --requirements (CLI 0.4.0 or later)." } }`.
   The old CLI prints `The API answered 410: check --conformance was removed: use ...` and exits
   1: the CI build fails, loudly, with the way out in the message. A silent pass (an empty report
   answered 200, exit 0) was considered and rejected: it would turn a gate green without checking
   anything. The MCP tools are no longer listed (an agent calling one gets the SDK's unknown-tool
   error).
5. The removal PR also deletes what only diagram conformance used: `matchDiagram`,
   `findUncoveredFlows`, `MATCH_FINDING_LEVELS` and `describeMatchFinding` in `packages/codemap`
   (`detectEntryPoints` stays, PR 3 uses it), `app/code-reviews/`, the conformance controller,
   the proposed-diagram suggestions (`code_map_suggestions`, `CodeMapSuggestionDraftsController`,
   `CodeMapProcessProposalsController`), the old web views, and drops the tables
   `code_reviews`, `code_review_findings`, `code_map_suggestions` and `diagram_code_links` (data
   the owner loses: links decided by hand and review findings; none of them is in the export).
   AGENTS.md loses the matching sentences (texts written in that PR).

## coreloom-ui reality check (origin/main `cd4fa47`, 2026-12-13)

Checked with read-only git commands on the clone (its own checkout is behind and was not
touched):
- `UmlDiagram` exists, on `@xyflow/react` 12.12.0, with its own layout (`uml-diagram-flow`,
  `uml-layout`); no ELK, no dagre.
- `AgentGraph` exists; its header says it lays agents out "in layers ... without a graph library";
  focus on a node's links, zoom in and out, a list view. It does not import React Flow.
- `CodeViewer` exists: `lineNumbers`, `startLine`, `highlight` (ranges), `wrap`, `copyable`,
  `maxHeight` and `renderLine(line, number)` "for a highlighter's tokens"; no colouring.
- `TreeView`, `Sheet`, `FindingCard`, `Command` exist; `CodeEditor` colours TypeScript, TSX,
  JavaScript, JSX, JSON, HTML, CSS, Markdown and Python with CodeMirror 6 and `@lezer/highlight`
  1.2.5. coreloom-ui also pins `@codemirror/lang-sql` 6.10.0 (apps/web does not install it yet).
- No `CodeGraph`; no `elkjs`, no `shiki` in its `package.json`.
- Licence: MIT. `THIRD_PARTY_NOTICES.md` says npm packages installed as a registry item's
  `dependencies` are not bundled in coreloom-ui and keep their own licences; an app that serves
  them in its bundle (apps/web) carries the obligation.
- Its AGENTS.md: a new dependency pinned to a version at least 14 days old, "prefer what's already
  installed", and a size budget per registry item (`pnpm registry:size`).
- `elkjs` on npm today: 0.12.2, licence `EPL-2.0 OR GPL-3.0-or-later`, 8.2 MB unpacked (the worker
  file alone is smaller; its size is measured in the UI PR, not assumed here).

## Open points and disagreements

Stated plainly; "disagree" marks where this plan departs from the framing.

- **D1. PR 0's list is too short (disagree with the framing's PR table).** The framing's PR 0 names
  route, table, column, validator and module nodes; its § 1 also wants jobs, entities, outbound
  calls, status values and apps on the graph. Without them in PR 0, PR 3 cannot draw the system
  level and a version 3 follows soon. PR 0 therefore adds `app`, `external` and `guard` kinds and
  the `guards` and `dispatches` edges. A job and a model get no kind of their own: a job is already
  a class or function with `entry: 'job'` in version 1 (so its key does not move), and a model is a
  class that `references` its table; status values are left to the extractors (PR 1), which may
  attach them to a column later without a new kind.
- **D2. ELK (agree to use it, with conditions).** It is the framing's choice and the only common
  library that lays out nested groups well. Conditions: a Web Worker and a separate chunk loaded
  only by the Code tab; a size budget in coreloom-ui; the EPL-2.0 notice where the bundle is
  served (apps/web: a notice the owner should have checked, since EPL-2.0 asks that the source
  be available when its object code is distributed); and stability through seeding, since ELK
  alone does not keep a layout from one map to the next: positions by code key from the previous
  layout as hints (`elk.layered` interactive strategies), children and edges sorted by key so the
  same graph gives the same layout, and a fitness test (no unchanged node moves past a tolerance).
  If the licence or the size is refused: a layered layout written in coreloom-ui (as `AgentGraph`
  does) for one level at a time, at the cost of nested groups.
- **D3. Lezer rather than Shiki (disagree with the framing's "(Shiki)").**
  AGENTS.md removes any front-end tool that duplicates coreloom-ui's stack; CodeMirror's languages
  and `@lezer/highlight` are in it, and `CodeViewer.renderLine` was made for this. Cost: fewer
  languages than Shiki (no Prisma, YAML, Go, Java, PHP grammars installed: plain text for them),
  and colours from the editor's theme rather than VS Code themes.
- **D4. PR 1: bundle from the repository rather than the published CLI (disagree with the
  framing; the owner decides).** See § "PR 1 and npm publication".
- **D5. The business module's kind name (settled in PR 0).** `domain`; `module` keeps its v1 meaning
  (an outside package), since its keys are stored in `diagram_code_links`.
- **D6. The reverse direction does not come out of PR 7's pass (disagree with the framing).** The
  framing says "the same pass" finds rules the code applies without a requirement. PR 7 calls the
  model per requirement, on the code linked to that requirement: it never reads code no requirement
  links to, which is exactly where unrequested rules live. So PR 8 adds a pass per business
  module (its validators, guards, routes and jobs), in the same sandbox session and under the same
  cap. A project with no specification gets its first draft from that pass only.
- **D7. The CI gate judges the last verdict, not the pushed code (limit the framing does not
  state).** Verdicts are model calls with the owner's provider, launched from the browser; CI has
  no key and calls no model. `check --requirements` therefore fails on the latest stored verdict,
  and can fail on `stale` ones (`--require-current`); it cannot say that the commit being pushed
  breaks a requirement. Judging on push would need a queued job spending the owner's money
  without the owner present (allowed by the provider rule if the job resolves the key in
  `process()`, but a new cost decision with its own cap): not in this plan.
- **O7. 100 requirements per project.** A real specification may hold more. PR 6 keeps 100 and
  the import says what it left out; this plan suggests 500 with a paginated list, for the owner to
  decide (the list routes and `projectDesign`'s `DESIGN_BLOCK_MAX_LENGTH` must then be checked).
- **O8. PR 7's cost and the proxy.** One call per requirement from the browser (each under 100 s),
  one sandbox per review session rather than per call (a clone each time would cost up to 30 s per
  requirement), an estimate and a cap shown before launch and enforced by the server. The content
  hash that lets "only what changed" work is computed by our extractor (PR 1) in the CLI or the
  sandbox; graphify gives none, and no source is stored.
- **O9. Line links.** A line is not a node. A link targets a node (route, validator, function,
  table). Lines are evidence of a verdict at a commit: they stay valid as a GitHub link at that
  commit forever, and on a new map they are kept only while the node's hash is unchanged (the
  evidence is then shown at the node's new position: offset from the node's first line). A changed
  node makes the verdict `stale`; no line survives a change.
- **O10. Undecidable and CI.** An undecidable `must` never fails CI by default (it would make the
  gate fail on performance or operations requirements the code cannot show); it is listed, and
  `--fail-on-undecidable` makes it fail for a team that wants every `must` decided.
- **O11. Where things land when the old views go.** `diagram_code_links`, `code_reviews`,
  `code_review_findings` and `code_map_suggestions` stay untouched until the removal (the old route
  reads them); the removal PR drops them (§ PR 9). `matchDiagram` and `findUncoveredFlows` go with
  it; `detectEntryPoints` stays.
- **O12. The generated "Code" architecture.** The framing wants it for export, annotation and
  milestones, but says nothing of its lifecycle. Regenerating it on each map would overwrite what
  the owner annotated; never regenerating it makes it stale. Recommendation: one architecture per
  project marked as generated, its views updated in place (same ids, `version + 1`, so links,
  decisions and milestones stay), the editor saying that edits are replaced at the next map, and a
  milestone taken by hand to keep a state. To settle in PR 3.
- **O13. Guards (NestJS).** Modelled as validators with a `validates` edge in PR 2, or a kind of
  their own (`guard`) in PR 0. A security requirement ("only the owner sees a private
  architecture") lives in a guard or an ownership check: a kind of its own would make PR 7's links
  and PR 8's badges clearer. Settled in PR 0: a `guard` kind with a `guards` edge, also used for
  AdonisJS middleware and `assertOwner`-like checks the extractor can name.
- **O14. Express.** Named "then" in decision 4, with no PR. Prisma (PR 2) already serves it; an
  Express reader is a twelfth PR after the owner has used PR 1 and 2.
- **O15. Export of the new data.** Code maps are not in the account's export today; requirement
  links, verdicts and graph texts are keyed to code and maps, so they stay out too. The
  `functional` category travels with requirements (PR 6).
- **O16. The extractor reads hostile code.** In the sandbox it parses files of a repository that
  may be hostile: it must never `require` or run them, never follow a symbolic link out of the root,
  and must bound its time and memory (`EXTRACT_LIMITS`); a parser bug is contained by the sandbox
  (no secret, no network after `isolate`). On a developer's machine (`map push`) it reads the
  developer's own code.
- **O17. Latency of the code panel.** A cold sandbox and a clone per opening (§ Decision 5). To be
  measured in PR 5 on the real install before anyone widens the exception.
- **O18. A content hash of a tiny span can be guessed.** The sha256 of a short constant (a
  low-entropy value) can be found back by brute force from the map. PR 1 decides how the extractor
  computes `contentHash`: only over spans above a size, or keyed per repository (an HMAC, which
  keeps two maps of the same repository comparable). Raised by the PR 0 review.
- **O19. The CLI's next release carries PR 0.** The CLI bundles `packages/codemap`: its next
  release leaves tests, generated and vendored code out of pushed maps. It keeps sending version 1
  maps while they hold no version 2 fact (`toCodeMapV1`), so it stays readable by an older
  instance. PR 0 adds no changeset for the CLI, so no release is prepared by it; the owner decides
  when a CLI release (and its changelog line) goes out.
- **O20. Left by PR 0 to PR 1.** Wiring `importAliasesFrom` (with every manifest's dependencies,
  following `tsconfig` `extends`) and `exclude` / `include` into `map push` and the GitHub import;
  aligning the `.graphifyignore` they write (`build/`, `vendor/`, `dist/`, `coverage/`, which
  graphify applies at any depth) with `DEFAULT_EXCLUDED_PATHS`, which changes what the CLI writes in
  users' repositories; and the residual case of an undeclared outside package whose root label
  matches exactly one file under an alias folder (linked today; every manifest's dependencies close
  most of it).

## Owner agreements, in one place

| What | Asked when | Blocks |
|---|---|---|
| PR 1: bundle from the repository (B) or published CLI (N) | before PR 1 starts | PR 1's sandbox half |
| The extractor's parser dependency (`@babel/parser` 7.29.8 or the `typescript` API) | end of PR 1's spike | PR 1 |
| If N: publication of `@coreloom-uml/cli` 0.3.0 (extractor + `map extract`) | PR 1, before the template step | PR 1's sandbox half, PR 3 on GitHub imports |
| CLI releases carrying the extractor (`map push`) and `check --requirements` | when the owner merges each changesets release | users getting them, not the server |
| `elkjs` in coreloom-ui (EPL-2.0) and its notice in apps/web; Lezer instead of Shiki | start of the UI PR | UI PR |
| Each PR's AGENTS.md text | at each PR's merge (the owner pastes it) | merge |
| The decision 5 exception text and `CODE_SOURCE_VIEW_LIMITS` | PR 5, before merge | PR 5 |
| The generated "Code" architecture's lifecycle (O12) | PR 3 | PR 3's UML part |
| Raising `REQUIREMENT_LIMITS.perProject` (O7) | PR 6 | nothing (PR 6 keeps 100) |
| The verdicts' default cap | PR 7 | PR 7 |
| Removal of the diagram-conformance API, tables and old views | after § PR 9's conditions | the removal PR |
| A new paid service | none expected: E2B is self-hosted and every model call is on the user's own key or subscription | — |

## Rough size (low confidence)

Order of magnitude for one developer, to be revised after PR 0 and the PR 1 spike: PR 0 3–5 days,
PR 1 6–10, PR 2 4–7, UI 8–15, PR 3 6–10, PR 4 3–5, PR 5 6–10, PR 6 4–6, PR 7 8–12, PR 8 5–8,
PR 9 step 1 3–5, the removal 2–4. The two branches overlap; the critical path is
0 → 1 → 3 → 4 → 5 → 8, with the UI PR alongside.

## Not checked by this plan

- The size of `elkjs`'s worker file, and whether the EPL-2.0 notice obligations are met by a
  notice in apps/web (a licence reading for the owner).
- Whether the self-hosted E2B install (Embed) supports the template builder's file copy
  (`Template().copy`); the type exists in `e2b` 2.64.0.
- How long a cold `CLONE_AT` takes on the real install for this repository (it sets PR 5's and
  PR 7's latency).
- How accurately the extractor finds routes on this repository: PR 1's fixture test measures it.
