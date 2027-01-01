# @coreloom-uml/cli

## 0.6.0

### Minor Changes

- 519384c: The CLI now keeps its manifest in `.coreloom/uml.json`, a folder shared with the other Coreloom commands, instead of `.coreloom-uml.json`. It still reads the old file, and `coreloom-uml pull` moves it. To move yours, upgrade the CLI, generate your agent conventions again, run `coreloom-uml pull` and commit the result: until then, `pull` leaves the file where the CLI installed by your workflow or your development container looks for it. Once it has moved, everyone who works in the repository needs this version of the CLI.

## 0.5.0

### Minor Changes

- a3211ae: `coreloom-uml pull` signs the development container in to GitHub. When the pulled files hold a container with the GitHub CLI, it opens the approval page once for the project on your machine, then every 90 days, and `gh` and `git push` work as soon as the container opens, a new one included. It needs Docker and a terminal; `coreloom-uml login --github` in the container still works.
  
  Upgrade the CLI and generate your agent conventions again. The key is now kept in a Docker volume shared by the containers of a project on the machine, and opens the one repository you choose, so a container signed in before signs in once more after it is rebuilt.

## 0.4.0

### Minor Changes

- 87dba7b: This version brings what the changelog of 0.3.0 announces but the 0.3.0 package on npm does not hold, because it was published before these changes were merged: `check --requirements` (with `--fail-on partial`, `--fail-on-undecidable`, `--require-current` and exit code 6), the deprecation warning of `check --conformance`, and the `reads` and `writes` edges in the maps sent by `map push`. If your CI runs `check --requirements`, pin 0.4.0 or later.
- c9f1fb8: Coding agents can work on GitHub in their owner's name. Attach the GitHub CLI to agent conventions, and the generated development container installs `gh` and signs it and Git in through Coreloom UML, without `gh auth login`: agents write issues, push branches and open pull requests. Connect GitHub under Settings, GitHub for your agents, then run `coreloom-uml login --github` in the container and approve one repository. An agent gets tokens for that repository only, for 8 hours at most, and Disconnect ends the authorization.
  
  Off by default: turn on the `agent-github` and `agent-tools` flags. First set `API_URL` on the API and, in production, `AGENT_SECRETS_ENCRYPTION_KEYS`, which encrypts the GitHub authorization. A GitHub App created before keeps its read-only rights: give it the new ones in its settings on GitHub, then accept them on each installation.
  
  The CLI gains `login --github`, `github run` and `github credential`, the last two called by the container, and `logout` forgets the GitHub key too.

## 0.3.0

### Minor Changes

- d7faf3f: `check --requirements` reads the latest verdict of each requirement of a project and exits with 6 when a `must` requirement is `not_met` (`--fail-on partial` adds `partial`; an `undecidable` one fails only with `--fail-on-undecidable`, a `stale` one only with `--require-current`; one with no verdict or a verdict the owner dismissed never fails). `--json` prints one object, as `check --conformance` does. `check --conformance` is deprecated: it still works and exits as before, and prints the API's deprecation message as a warning on stderr.
- 341e508: `pull`, `status` and `check` follow the project named in `.coreloom-uml.json`, whichever agent conventions it follows. When several projects share the same conventions, `init` lists each one and `pull --config` asks which project the repository is. Upgrade the CLI before sharing conventions: an older one only knows the conventions, so once its project leaves them it writes the files of the one project left.

### Patch Changes

- 9009122: Code maps now hold `reads` and `writes` edges: a function or method that reads or writes a table through Lucid, TypeORM or Prisma is linked to that table, in maps imported from GitHub (behind the `code-graph` flag) and in maps sent by `map push`.

## 0.2.0

### Minor Changes

- e205300: The CLI starts the MCP servers attached to agent conventions: `coreloom-uml mcp run <slug>`, which every coding tool's settings call for a server that needs values, reads the server and its values from the instance each time it starts (with a key holding the `secrets` ability alone, stored by `config set-key --secrets` for one API only), then starts the local server with the values in its own environment, or bridges standard input and output to the remote one over Streamable HTTP, adding the headers. Nothing is written on disk. `status` lists what each tool lacks, names only, and `status --env-example` adds the variables the attached APIs read to `.env.example`. A generation now answers its `agentConfigId`, so that a manifest pulled by project names the conventions themselves.
  
  The "Tool values" recommendation now names `config set-key --secrets`; `CATALOG_VERSION` is 0.21.1.
- 37a22e3: `coreloom-uml login` connects through the browser: it shows a code and opens the app's `/cli/login` page, where the owner checks the code and approves (reading, and writing when ticked), and the CLI gets a new key by itself. `--with-token` still takes a key pasted by hand, as does an instance without browser login.
- 28b93da: `login` connects the CLI to an instance and stores its key for that instance only (it becomes the default), `init` sets a repository up by picking agent conventions from a list, and `doctor` checks the setup and says what to fix. `pull` now says how to turn the Git hooks on when it writes them.

### Patch Changes

- 63be381: The npm package carries its licence, CI installs the package npm would publish and runs it before anything ships, and releases publish it through npm's trusted publishing, with provenance and no stored npm token.

## 0.1.0

### Minor Changes

- 1cebc8b: Agent conventions hold skills chosen freely among those with an approved copy, suggested or not:
  an "Installed skills" card adds and removes them (`PUT /agent-configs/:id/skills`, the
  `installable` filter of `GET /skills`), each generation records them, and `coreloom-uml pull`
  installs their approved copies into the skills folders of the conventions' coding tools.
- eadaa2b: First release of `@coreloom-uml/cli`: `npx @coreloom-uml/cli pull --api-url <url> --project <id>`
  writes a project's latest agent conventions generation (AGENTS.md and pointer files) into the
  current repository, inside a managed block, leaving the rest of each file alone. `status` compares
  the local blocks with the last pull and checks for a newer generation; `config set-key` stores an
  API key read on standard input.
- 8ccf1cf: Agent conventions now generate settings files that the tools enforce by themselves, next to AGENTS.md: `.claude/settings.json` for Claude Code (the checks allowed and run in a `Stop` hook, the other package managers denied, and a fixed deny list: reading `.env*` and `secrets/`, `git push --force`, `rm -rf`), `.codex/config.toml` for Codex (approval policy and sandbox mode from the autonomy answer) and `.gemini/settings.json` for Gemini CLI (the checks allowed). They replace the Claude Code permissions recommendation. The CLI merges its entries into a JSON settings file and keeps everything else in it, writes a `#`-marked block at the top of a TOML one, asks before any change to a settings file, and `status` reports `keys edited` when an entry it wrote is gone.
- c8702f3: `pull` manages role files whole: it replaces a role file instead of adding a second copy of it, and
  deletes it once the role is gone. A role file edited by hand is only replaced or deleted after a
  confirmation. `status` and `check` compare role files whole and report `file edited`.
- 1639e4c: Architecture rules that can be checked: when a project's package diagrams draw dependencies
  between packages, a generation also holds a `.dependency-cruiser.cjs` whose `forbidden` rules
  refuse every dependency between two packages that no arrow draws, and the `Architecture` section
  of `AGENTS.md` tells the agent to run `npx depcruise <folders>` before handing work back. A
  package is matched by its name, read as a folder path from the repository root (`domain` inside
  `src` is `src/domain`); packages whose name is not a folder path, and diagrams of other kinds, are
  left out. `pull` writes the file in a managed block behind `//`, so rules and options added after
  the block are kept (catalog 0.6.0).
- 986c163: `coreloom-uml check` lets CI verify that a repository's agent conventions are applied and up to
  date: it exits with 0 only when every managed block matches the latest generation, 2 when a block
  was edited by hand, 3 when a newer generation exists and 4 when a block or its file is missing
  (`--json` for a machine-readable answer). Each generation now also recommends the GitHub Actions
  steps that run it with `CORELOOM_UML_API_KEY` from the secrets, followed by the project's own
  checks (catalog 0.6.0).
- d846978: `coreloom-uml map push --project <id>` sends a map of the repository's code to a project: it runs
  graphify on the machine (`GRAPHIFY_BACKEND=none`, no model and no key), or reads a `graph.json`
  with `--graph`, turns the graph into a code map there and uploads it gzipped, so the code itself
  never leaves the machine. The map is labelled with the `origin` remote (credentials dropped), the
  branch and the commit. The API key needs the `write` ability. The README has a GitHub Actions
  workflow that sends a new map on every push.
- 64b223c: Conformance of diagrams to the code, without any model: `GET /projects/:id/code-maps/conformance` weighs how every diagram of a project matches a code map (`error` when the code contradicts the diagram, `warning` when the diagram is behind it), `coreloom-uml check --conformance` fails a CI build on it (`--fail-on error|warning`, `--push` to send a fresh map first, `--json`, exit code 5), and the MCP server gains `get_code_conformance` (open review findings and the match, per diagram) and `list_undocumented_processes`, listed when code maps are turned on. Generated agent conventions mention both tools (catalog 0.17.0).
- b57eaa1: Agent conventions now generate a rules file for Codex, `.codex/rules/coreloom-uml.rules`, next to `.codex/config.toml`: it forbids `git push --force`, `rm -rf` and the other package managers, and lets the checks run without asking unless the assistant must always ask first. Codex loads it once the project is trusted. A rule matches the first words of a command only, and cannot forbid reading a file such as `.env`. The CLI writes the file as a `#`-marked block, keeps the rules added outside it, and asks before any change to it.
- 0284957: Agent conventions can now render a sandboxed development container for the coding assistant.
  The security questionnaire asks where the assistant runs; with "in a sandboxed development
  container", a generation also holds `.devcontainer/devcontainer.json` (a pinned Node.js image,
  the chosen tools' command lines at exact versions, the workspace as the only folder of your
  machine, nothing forwarded from it) and `.devcontainer/init-firewall.sh`, which refuses all
  outgoing traffic except DNS, the package registry, GitHub and the hosts of the chosen tools, takes
  root access away from the container user, and fails the start when a blocked host answers. With
  "never" as the network answer, only the tools' own hosts stay reachable. AGENTS.md tells the
  assistant never to touch the firewall, and a recommendation says how to open the container, what
  it stops and what it does not. `coreloom-uml pull` writes the script in a managed block (a line
  such as `EXTRA_ALLOWED_DOMAINS="uml.example.com"` above it is kept) and asks before any change to
  either file.
- 15c93fc: Agent conventions now generate gates that hold whatever tool wrote the change. Git hooks in `.githooks/`: `pre-commit` runs your checks and the dependency rules, `commit-msg` enforces Conventional Commits and refuses a message that credits an assistant, each only when the answers say so. A GitHub Actions workflow, `.github/workflows/agent-conventions.yml`, replaces the steps that were only recommended, when a new optional question of the Git workflow questionnaire asks for it: it checks that the conventions are current (skipped with a warning when the `CORELOOM_UML_API_KEY` secret is missing), installs the dependencies, runs your checks (quoted, so a `:` no longer breaks the file), and scans for secrets with a pinned gitleaks binary when secrets must stay out of the repository. The CLI writes them as `#`-marked blocks, starts a new hook with `#!/bin/sh`, makes it executable and asks before any change to them. It never changes Git's configuration: it prints `git config core.hooksPath .githooks` for you to run.
- 001f057: Skills the admin approved can be installed. `GET /skills/:slug/copy` serves the newest approved
  copy of an active, eligible skill (never a pending one, never from GitHub), and the new
  `coreloom-uml skills add <id>... --target <tools>` writes it into each tool's skills folder
  (`.agents/skills`, `.claude/skills` or `.github/skills`), asking before it replaces or deletes a
  file there. `pull` and the generation page show each skill's id.
- 5893a5e: Agent conventions no longer have to live in a project, like architectures. Each configuration has a name and is addressed by its own id under `/agent-configs` (`GET`/`POST /agent-configs`, `GET`/`PATCH`/`DELETE /agent-configs/:id` and its answers, rules, generations, proposals and imports); `PATCH { projectId }` moves one into a project (still at most one per project, 409 otherwise) or out of it with `null`. Outside a project, a configuration reads from the account's architectures outside any project. The app gains an Agent conventions page listing them all; the project tab keeps working. The CLI pulls with `--config <id>`; `--project <id>` and manifests written by earlier versions keep working through `GET /projects/:id/agent-config/generations/latest`.

### Patch Changes

- a580df0: Agent conventions now suggest skills. Each generation lists up to 5 third-party skills that fit
  the answers and up to 3 that go against them, with the reasons, from a catalog of 8 hand-checked
  Agent Skills pinned to a tag or a commit. The generation screen shows them as links, marked as
  third-party resources not checked by Coreloom, and `coreloom-uml pull` prints the compatible ones.
- 6ecfbef: `coreloom-uml pull` installs the copy of each held skill that the generation recorded, the one its page shows, instead of the newest approved one; `GET /skills/:slug/copy` takes `version` for it.
- 457fee8: Activity diagrams can be compared with the code. Their actions are linked to functions (proposed
  by name, or linked by hand in the Code tab; a diagram drawn from a code map already has its links)
  and their partitions to classes, files or folders. The conformance review then reads the source of
  those functions and checks the order of the actions, the decisions and their guards. An action
  described in prose that matches nothing is not reported.
