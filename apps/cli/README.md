# @coreloom-uml/cli

Writes [Coreloom UML](https://github.com/Eldenn/coreloom-uml) agent conventions into a
repository: the `AGENTS.md` that coding assistants read, plus a short pointer file for each tool
that does not read `AGENTS.md` natively. The conventions are written and generated in the
Coreloom UML app; this CLI only pulls the latest generation. It also sends a map of the
repository's code to a project, without the code itself (`map push`, below).

Only a **managed block** is written, between these markers:

```md
<!-- coreloom-uml:begin · managed block, edits inside it are replaced on the next pull -->
…
<!-- coreloom-uml:end -->
```

Everything outside the block is yours and is never touched.

The generation can also hold **settings files**, which make a tool enforce part of the
conventions (commands it may run without asking, what it must never read or run, checks run
before it hands back): `.claude/settings.json`, `.gemini/settings.json`, `.codex/config.toml` and
`.codex/rules/coreloom-uml.rules`.

- In a TOML file, the block uses `#` markers and is put at the top of the file, before any table.
  A file that already sets one of the block's keys is refused: remove that line first.
- In a Codex rules file (`.rules`, Starlark), the block uses `#` markers too; rules you add
  outside it are kept.
- A JSON file cannot hold markers, so the CLI owns **entries** instead: its entries are merged
  into your file (objects key by key, lists as sets), and `.coreloom/uml.json` records them. The
  next pull takes out the entries it wrote and adds the new ones; everything else in the file is
  kept. The file is rewritten as plain JSON: comments are not supported.

Because a settings file decides what the assistant may run on your machine, every change to one
is shown and confirmed first (or accepted with `--yes`).

When the project's package diagrams draw dependencies between packages, the generation also holds a
`.dependency-cruiser.cjs` for [dependency-cruiser](https://github.com/sverweij/dependency-cruiser):
its block uses `//` markers, so rules and options you add after the block
(`module.exports.forbidden.push(…)`) are kept. A package is matched by its name, read as a folder
path from the repository root. The file is code that dependency-cruiser runs, so every change to
it is shown and confirmed first too.

The generation also holds gates that apply to every commit, whatever tool wrote it:

- **Git hooks**, `.githooks/pre-commit` (your checks, and the dependency rules when there are
  some) and `.githooks/commit-msg` (the commit message format and the refusal to credit an
  assistant, when the conventions say so). The block uses `#` markers; lines you add before or
  after it are kept. When the CLI creates the file it writes `#!/bin/sh` as its first line, and
  it makes the file executable on every write (on Windows, where there is no such bit, run
  `git update-index --chmod=+x` on each hook once). A block is never added to an existing hook
  written in another language than shell. **The CLI never changes Git's configuration**: the
  hooks run only once you have told Git to read the folder, in each clone:

  ```sh
  git config core.hooksPath .githooks
  ```

  If another tool already owns the hooks path (Husky, for instance), call the scripts from its
  hooks instead: `sh .githooks/commit-msg "$1"`.
- **A GitHub Actions workflow**, `.github/workflows/agent-conventions.yml`, when the Git
  workflow rule asking for it is held: it runs `check` (below), then your checks. The block uses `#` markers; steps you add after it, at the same
  indentation, are kept. `check` needs the `CORELOOM_UML_API_KEY` repository secret, which is only sent to the address of
  your instance, written in the workflow. When the instance has no public https address, the workflow reads
  it from the `CORELOOM_UML_API_URL` repository variable instead. Without the secret (a pull request from a
  fork, or a secret not configured) or without an address, that step is skipped with a warning and the
  others still run. An existing file of that name without a block is refused rather than appended to.

Both are code that runs on your machine or in your CI, so every change to one is shown and
confirmed first (or accepted with `--yes`).

When the security rule for a sandboxed development container is held, the generation also
holds `.devcontainer/devcontainer.json` (merged entry by entry like any JSON file, so it cannot hold
comments) and `.devcontainer/init-firewall.sh`, the container's firewall. The script's block uses
`#` markers: a line you add above it, such as `EXTRA_ALLOWED_DOMAINS="registry.example.com"`, is kept.
To run `pull` in the container, add your instance's host there too, unless the GitHub CLI is attached:
the firewall then lets the instance through by itself.
It is run with `bash`, so the CLI does not make it executable. Both files decide what runs in the
container, so every change to them is shown and confirmed first too.

**Role files** (`.agents/roles/<slug>.md`, `.claude/agents/<slug>.md`, `.codex/agents/<slug>.toml`)
have no markers: the CLI owns them whole, from the first line to the last. A pull replaces such a
file entirely and deletes it once the role is gone. A role file edited by hand, or a file of that
name the CLI did not write, is only replaced or deleted after a confirmation (or with `--force`),
like a block edited by hand. A Codex role sets the sandbox the agent runs in, so writing one is
confirmed too.

**Tools.** When the conventions hold tools (MCP servers, HTTP APIs), the generation declares the
servers in each tool's settings: `.mcp.json` (Claude Code and GitHub Copilot), `.cursor/mcp.json`,
`.codex/config.toml` (as `mcp_servers.<slug> = { … }` lines in the block) and
`.gemini/settings.json`. No value is ever written: a server that needs one (a token, a key) is
declared as `coreloom-uml mcp run <slug>` (below), which reads its values from your instance each
time it starts. An HTTP API is described in `AGENTS.md` only; the agent reads its token from the
environment it runs in (see `status --env-example`).

**The GitHub CLI.** When the conventions hold it, the development container installs `gh` and this
CLI, and signs `gh` and Git in through your instance: no `gh auth login`. `pull` signs the
container in too (below); `login --github` does it from inside. Either lasts 90 days. A rebuild keeps the
sign-in, in a Docker volume that every container of the project on your machine shares: a key opens one repository, so with several
repositories in a project, the last one approved is the one that works. Git remotes must use HTTPS: the firewall refuses port 22 to every host, and the addresses
`ssh.github.com` had when the container started. `gh` never prompts there (`GH_PROMPT_DISABLED`): pass
every value it needs as a flag, such as `gh issue create --title … --body …`. The agent can read the
key and the tokens it gets, which open one repository only. When the instance does not answer, the
container still starts, but `gh` and pushes to GitHub fail. With the network rule set to `none`,
nothing of this is installed.

Requires Node.js 22 or newer.

## Quick start

1. Connect the CLI to your instance, once per machine:

   ```sh
   npx @coreloom-uml/cli login      # asks for the API's address, then opens the browser to approve
   ```

2. At the root of your repository:

   ```sh
   npx @coreloom-uml/cli init       # pick the agent conventions from a list, then pull them
   ```

   Commit `.coreloom/uml.json` with the files written. Later, `pull` updates them, `status`
   compares them, and `doctor` checks the whole setup and says what to fix.

In CI, or to script it, skip `login` and `init`: set `CORELOOM_UML_API_KEY` and run
`pull --api-url <url> --project <id>` (the id is in the project page URL, `/projects/7`), or
`--config <id>` for conventions no project follows (`/agent-configs/12`).

## Commands

### `login [--api-url <url>] [--with-token]`

Asks for the instance's API address (unless given), then shows a code and opens the app's page
(`/cli/login`), where you check that the page shows the same code and approve, allowing writing or
not (`write` is for `map push` and `check --push`). The CLI waits meanwhile and gets a new key,
`read` (and `write` if allowed), valid 90 days and listed with your API keys in the app, where you
can revoke it. A login unanswered for 10 minutes expires. With `--with-token`, outside a terminal,
or against an instance that has no browser login yet, it takes a key made in the app instead
(**Settings → API keys**), typed hidden or read on standard input.

Either way it checks that the instance accepts the key, and stores it in the user configuration file
for **that instance only**: the CLI never sends it to another. The instance becomes the default,
used whenever neither a flag, `CORELOOM_UML_API_URL` nor a manifest names one. Log in to several
instances to switch between them; the last one is the default. `logout [--api-url <url>]`
forgets one instance's keys, the one of `login --github` included (revoke them in the app too if they
may have leaked). `login --github` makes no instance the default: when its key is the only one stored,
name the instance with `--api-url` or `CORELOOM_UML_API_URL` (the container sets it when it can reach
the instance).

### `login --github [--api-url <url>]`

Signs `gh` and Git in to GitHub, in your name, for one repository. Connect GitHub first in the app
(**Settings → GitHub for your agents**), and run it in a repository whose `.coreloom/uml.json` names a
project (`pull --project <id>`). It opens the same page as `login`, where you pick the repository and
the name and email its commits carry. The instance's address comes from `--api-url` or
`CORELOOM_UML_API_URL`, else it is asked: never from the manifest, which anyone who can commit could
change. HTTPS only (or `localhost`, or `host.docker.internal` from a container on the same machine).

The key opens GitHub tokens for that repository and nothing else, lasts 90 days, and is sent only to
the instance it came from. It is stored in the user configuration file, next to the other keys, and the
commit identity in a `gitconfig` beside it, which the development container's Git reads. For another
repository, sign in again: the new key replaces the stored one (revoke the old one in the app).

### `init [--api-url <url>] [--dry-run] [--yes]`

Sets a repository up in one go: logs in first when there is no key for the instance (in a
terminal), lists the account's projects with the agent conventions each follows, then the
conventions no project follows, and pulls the one you pick (the only one, when there is a single
one). Without a terminal and with several, it lists the commands to run and stops. A repository that already holds `.coreloom/uml.json` is left alone: run `pull`.

### `doctor [--api-url <url>]`

Checks, one line each, Node.js, the instance, the key and what it opens, the repository's
manifest and whether a newer generation exists, and whether Git runs the hooks of `.githooks/`,
and says how to fix each problem. Never writes. Exits with 1 when a check fails (`✖`), 0 otherwise
(warnings, `!`, included).

### `pull [--api-url <url>] [--config <id> | --project <id>] [--dry-run] [--yes] [--force]`

Fetches the latest generation and, for each file, does what the table says. Several projects can
share the same conventions, each with files of its own: `--project` names the one this repository
is, and the next pulls keep asking for that project, even once it follows other conventions. With
`--config` (or a manifest from an older version) and conventions several projects share, the CLI
asks which project in a terminal, else lists the commands to run and stops. It never writes the
files of a project other than the manifest's without asking.

| The file…                                                 | What happens                                                |
| --------------------------------------------------------- | ----------------------------------------------------------- |
| does not exist                                            | it is created with the block alone                          |
| exists without markers                                    | the block is added at its end, after a confirmation         |
| holds the block the last pull wrote                       | the block is replaced                                       |
| holds a block edited by hand                              | the diff is shown and a confirmation asked                  |
| left the generation (a target was removed)                | its block is removed, and the file deleted if left empty    |
| is a settings file, a hook or a workflow with new content | the diff is shown and a confirmation asked                  |
| is a JSON file missing an entry it was given              | it counts as edited by hand: same as a block edited by hand |
| is a role file                                            | it is replaced whole, and deleted once the role is gone     |

- `--dry-run` shows the plan and the diffs, and writes nothing.
- `--yes` answers yes to every question, except for a block edited by hand: the CLI then writes
  nothing and exits with code 2. Add `--force` to overwrite such blocks too.
- Without a terminal (CI, a pipe), a pull that needs a confirmation stops and asks for `--yes`.

When the files hold a development container with the GitHub CLI, `pull` ends by signing it in to
GitHub, so that `gh` and `git push` work as soon as it opens. The first time for a project on your
machine, and once the key expired or was revoked, it opens the page of `login --github` for your
approval; otherwise it asks nothing. The key goes straight into the container's Docker volume: never in
the repository, a file of your home or an argument. It needs Docker, a terminal, no `--yes`, and an
instance you chose: connected with `login`, or named by `--api-url` or `CORELOOM_UML_API_URL`, not by
the manifest alone. When it cannot, it says why and what to run; the files are written all the same.

Every path the server sends must be relative, normalized and inside the current folder, with no
symbolic link on the way; anything else is refused before any write.

The recommendations of the generation (settings to change by hand, for instance) and the
compatible skills are printed at the end, links only. The skills the configuration holds (chosen
on its page) are then installed as `skills add` does, into the skills folders of the
configuration's tools: the approved copy that was served when the generation was made, the one its
page shows, asking before a file is replaced. A skill that had no such copy then, or whose copy is no
longer served, is reported and the exit code is 1; the files are written anyway.

### `status [--api-url <url>] [--env-example]`

For each file of the last pull: `unchanged`, `block edited`, `file edited` (a role file that no
longer holds what the last pull wrote), `keys edited` (a JSON settings file that lost an entry the
last pull wrote), `block missing` or `file missing`.
With an API key at hand, also says whether a newer generation exists and, for each tool the
conventions hold now, what it lacks, names only: `no value` (a server's required variable has no
value in the Tools card, so it does not start), `not in env` (an API's variable is not set in this
environment), and whether the secrets key `mcp run` needs is stored. Never writes, except with
`--env-example`, which adds the variables the APIs read to `.env.example`, names only, after a
comment naming their tool (a name the file already lists, even commented out, is not added again).
The servers' variables never go there: they are never in the environment.

### `check [--api-url <url>] [--json]`

For CI: the same comparison as `status`, answered by the exit code. It exits with 0 only when
every managed block is the one the last pull wrote **and** that pull is the latest generation.
It needs the committed `.coreloom/uml.json` and an API key (`read` is enough), never asks
anything and never writes.

| Code | Meaning                                                     |
| ---- | ----------------------------------------------------------- |
| 0    | Every block matches the latest generation                   |
| 1    | Could not check: no manifest, no key, network, refused key… |
| 2    | A block was edited by hand                                  |
| 3    | A newer generation exists: run `pull` and commit            |
| 4    | A block, or its file, is missing                            |

When several apply, the first of 2, 4, 3 is returned (edited, then missing, then stale). `--json` prints one object instead of text: `ok`, `exitCode`, `generationId`,
`latestGenerationId` and `files` (`path`, `state`).

When the Git workflow rule for it is held, the generation holds a GitHub Actions workflow
that runs it, then your own checks: `.github/workflows/agent-conventions.yml`, written by `pull`.
It reads the key from the `CORELOOM_UML_API_KEY` repository secret, sends it only to the address the
workflow names, and runs a CLI installed outside the checkout.

In another CI, do the same. Install the CLI (pin the version you use) outside the checkout, in a step
that does not have the key: `npx` in the checkout would run a CLI committed in `node_modules`. Then run
`check` with `CORELOOM_UML_API_KEY` and, always with it, `CORELOOM_UML_API_URL` or `--api-url`: without
an address, the CLI sends the key to the one `.coreloom/uml.json` names, which a pull request can change.

### `check --requirements [--api-url <url>] [--project <id>] [--fail-on not_met|partial] [--fail-on-undecidable] [--require-current] [--json]`

For CI: checks where the project's **requirements** stand. It reads the latest verdict of each
requirement (`met`, `partial`, `not_met` or `undecidable`), as the owner's model judged it in the
app's Design tab, at the commit it read, and fails with 6 when a `must` requirement fails:

| Verdict of a `must` requirement | Fails the check                         |
| ------------------------------- | --------------------------------------- |
| `not_met`                       | always                                  |
| `partial`                       | with `--fail-on partial`                |
| `undecidable`                   | with `--fail-on-undecidable`            |
| any verdict marked `stale`      | with `--require-current`                |
| no verdict yet                  | never (listed as "no verdict")          |
| dismissed by the owner          | never (the owner judged the verdict wrong) |

A `should` requirement is listed, never failed. Marking a verdict done in the app does not change
the check: a new verdict does. No model is called and no code is sent: the check reads the stored
verdicts, so it says where the requirements stood when they were last judged, not whether the
commit being built breaks one (`--require-current` fails when the code a verdict read changed
since).

- `--project` can be left out when `.coreloom/uml.json` names a project. The key needs `read`.
- `--json` prints one object: `ok`, `exitCode`, `failOn`, `failOnUndecidable`, `requireCurrent`,
  `projectId`, `failing` (`id`, `reason`), `project` and `requirements` (each with its `verdict`:
  `verdict`, `commit`, `stale`, `resolution`, `evidence`, `provider`), and `counts`. Everything
  else goes to stderr.

```yaml
      - run: npx --yes @coreloom-uml/cli@<version> check --requirements --project 7
        env:
          CORELOOM_UML_API_URL: ${{ vars.CORELOOM_UML_API_URL }}
          CORELOOM_UML_API_KEY: ${{ secrets.CORELOOM_UML_API_KEY }}
```

### Moving from `check --conformance`

`check --conformance` is deprecated: requirement verdicts replace the matching of diagrams with
the code. Until it is removed, the API still answers it as before, adds a `deprecation` field (in
`--json`) and `Deprecation` and `Sunset` headers, and this CLI prints the message as a warning on
stderr; the exit codes do not change. Replace `check --conformance` with `check --requirements` in
your CI (the key then only needs `read`, and graphify is no longer needed), and coding agents read
`list_requirement_status` and `requirements_for_paths` from the MCP server instead of
`get_code_conformance` and `list_undocumented_processes`.

### `check --conformance [--api-url <url>] [--project <id>] [--map <id> | --push [--graph <path>]] [--fail-on error|warning] [--json]`

Deprecated: see [Moving from `check --conformance`](#moving-from-check---conformance).

For CI: checks that the project's **diagrams still match the code**. The API matches every
diagram the map can check (package, component, class, sequence, C4) against a code map, the
project's newest ready one by default, and weighs each finding. No model is called and no code is
sent: the match is deterministic, the same map and diagrams always give the same answer.

| Level     | Finding                                                                          |
| --------- | -------------------------------------------------------------------------------- |
| `error`   | An element nothing in the code matches; a dependency drawn that the code lacks   |
| `warning` | A link to code that is gone; a dependency the code has that the diagram omits    |

It exits with 5 when a finding reaches `--fail-on` (`error` by default; `warning` counts errors
too), 0 otherwise. Undocumented processes are counted, never failed on. Links you confirm or
ignore in the app's Code tab are taken into account, so a false finding is fixed there once.

- `--project` can be left out when `.coreloom/uml.json` names a project. The key needs `read`.
- `--map <id>` checks a given map of the project.
- `--push` first maps the repository and sends the map, as `map push` does (the key then needs
  `write`, and graphify must be installed unless `--graph` names a `graph.json`), then checks
  against that map: the check always reads the commit being built.
- `--json` prints one object: `ok`, `exitCode`, `failOn`, `projectId`, `codeMap`, `counts`,
  `diagrams` (each with its `findings`: `kind`, `level`, `message` and the elements or code keys
  involved), `notChecked` and `undocumentedProcesses`. Everything else goes to stderr.

A workflow that checks every pull request against a map of its own commit (pin the CLI version
you use; `CORELOOM_UML_API_KEY` needs `write` because of `--push`):

```yaml
name: Diagram conformance

on:
  pull_request:

permissions:
  contents: read

jobs:
  conformance:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 22
      - run: pipx install graphifyy==0.9.108
      - run: npx --yes @coreloom-uml/cli@<version> check --conformance --push --project 7
        env:
          CORELOOM_UML_API_URL: ${{ vars.CORELOOM_UML_API_URL }}
          CORELOOM_UML_API_KEY: ${{ secrets.CORELOOM_UML_API_KEY }}
```

Without `--push`, the check reads the newest map the project has (sent by `map push` on `main`,
or read by the server from GitHub) and needs only `read`.

### `map push [--api-url <url>] [--project <id>] [--graph <path>] [--repository <url>] [--branch <name>] [--commit <sha>] [--dry-run]`

Sends a **map of the repository's code** to a project, so that the app can match its diagrams
against the code. Run it at the repository root. The map is read on your machine by
[graphify](https://github.com/Graphify-Labs/graphify), which parses the code with tree-sitter;
the CLI then turns graphify's graph into a Coreloom UML code map, adds what its own readers find
in the code (for AdonisJS: the routes with their controller methods and middleware, the tables
and columns the migrations leave, the Lucid models and their relations, the VineJS validators,
the jobs and the outside services the code calls), and sends that, gzipped. The readers parse
the files and never run them. **The code itself never leaves the machine**: a map holds file
paths, the names of classes, functions and methods, their line numbers and the links between
them (imports, calls, inheritance), never a line of source; a part of the code long enough (128
bytes or more) also gets the sha256 of its text, so that the app can tell what changed between
two maps.

```sh
uv tool install graphifyy==0.9.108     # once (or pipx install graphifyy==0.9.108); Python 3.10+
npx @coreloom-uml/cli map push --api-url https://coreloom.example.com/api --project 7
```

The project id is in the URL of the project page (`/projects/7`). The key needs the **`write`**
ability, and code maps must be turned on for your account.

- graphify runs with `GRAPHIFY_BACKEND=none` and its query log off, so no model is called and
  no key is needed; no variable whose name ends in `API_KEY`, `_TOKEN` or `_SECRET` is passed to
  it. It writes `graphify-out/` (add it to `.gitignore`) and reads `.gitignore`. When there is no
  `.graphifyignore`, the CLI writes one that leaves out dependencies, generated code and, at the
  root of each package, its build output (`/dist/`, `/apps/api/build/`...).
- Without graphify, the CLI sends the `graphify-out/graph.json` an earlier run left, and warns
  that it may be older than the code. `--graph <path>` sends a given `graph.json` and does not run
  graphify. Only graphify 0.9.108's format is read (`schema_version` 1); another version is
  used with a warning, and a graph the CLI cannot read is refused before anything is sent.
- The map is labelled with the `origin` remote as a web address (`git@github.com:acme/app.git`
  becomes `https://github.com/acme/app`; a user name or token in the URL is dropped), the branch
  and the commit. `--repository`, `--branch` and `--commit` set them instead. In a detached
  checkout, the branch comes from `GITHUB_HEAD_REF` or `GITHUB_REF_NAME`. When the working tree
  has uncommitted changes, the CLI warns that the map holds them but names the last commit.
- `--project` can be left out when `.coreloom/uml.json` names a project.
- `--dry-run` reads the code and prints the map's size, and needs neither a key nor a project.
- A project keeps its five newest maps.

To send a new map on every push to `main`, add a workflow such as this one, with an API key that
has the `write` ability in the `CORELOOM_UML_API_KEY` secret and the API URL in the
`CORELOOM_UML_API_URL` variable (pin the CLI version you use):

```yaml
name: Code map

on:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  code-map:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 22
      - run: pipx install graphifyy==0.9.108
      - run: npx --yes @coreloom-uml/cli@<version> map push --project 7
        env:
          CORELOOM_UML_API_URL: ${{ vars.CORELOOM_UML_API_URL }}
          CORELOOM_UML_API_KEY: ${{ secrets.CORELOOM_UML_API_KEY }}
```

### `skills add <id>... [--api-url <url>] [--target <tools>] [--dry-run] [--yes]`

Writes the approved copy of each skill (its id is on the Skills page, and `pull` prints it) into
the skills folder of each tool given (comma-separated, `generic` by default), as
`<folder>/<name>/`:

| Tool                                      | Folder           |
| ----------------------------------------- | ---------------- |
| `codex`, `cursor`, `gemini-cli`, `generic` | `.agents/skills` |
| `claude-code`                             | `.claude/skills` |
| `github-copilot`                          | `.github/skills` |

Only a copy the instance's admin read and approved is served: never a newer copy still waiting,
never the skill's repository. An agent follows a skill as instructions and may run its scripts,
which keep their execute bits. The folder is the skill's own: files the copy no longer holds are
deleted, and replacing or deleting a file there is asked first (`--yes` does without asking;
without a terminal it stops). Every path is checked like `pull`'s, and a symbolic link in the
folder is refused.

### `mcp run <slug>`

What the coding tools' settings start a server that needs values with; you do not run it yourself.
From the current folder or the closest one above that holds `.coreloom/uml.json`, it asks the API
for the server as the pulled generation froze it and for the values of its variables, then:

- a local server (a pinned npm, PyPI or OCI package, or a custom command) is started with the
  values in its own environment, wired to the coding tool's standard input and output (`npx`,
  `uvx` or Docker must be installed; a container gets each value with `-e NAME`);
- a remote server is reached over Streamable HTTP: the CLI bridges standard input and output to
  it and adds the headers built from the values (Coreloom UML's own server is the instance's
  `/mcp`). Redirects are not followed.

The values stay in memory: nothing is written on disk, and neither the coding tool nor the agent
ever has them in its environment. Without the API (offline, a revoked key, a value missing in the
Tools card), the server does not start and the reason is printed on standard error, which the
coding tools show in their MCP logs. Every read is logged by the instance, variable names only.

It needs a key of its own, stored with `config set-key --secrets`.

### `github run <command> [arguments]`

What `gh` is in the development container; you do not type it yourself. It asks the instance for a
GitHub token (8 hours at most), starts the command with it in `GH_TOKEN`, for that process only, and
answers its exit code. `gh` never prompts (`GH_PROMPT_DISABLED`): a value it needs is passed as a flag.
The arguments are passed on as they are. An inherited `GITHUB_TOKEN` is taken
out. Nothing is written on disk, and each command asks for its own token.

### `github credential <operation>`

Git's credential helper in the development container; Git calls it, not you. It answers `get` for
`https://github.com` only, with a token asked for in the same way, and stays silent for any other host
or operation. Without a token it says why on standard error and stops Git, which would otherwise ask
for a password.

### `config set-key [--secrets [--api-url <url>]]`

Reads an API key (hidden in a terminal, or from standard input) and stores it in
`$XDG_CONFIG_HOME/coreloom-uml/config.json` (`~/.config/coreloom-uml/config.json` by default),
readable by you only, for any instance that has no key of its own from `login` (prefer `login`, which
binds a key to its instance). `CORELOOM_UML_API_KEY` takes precedence over it.

With `--secrets`, it stores instead the key `mcp run` reads tool values with: create it on your
account page with the `secrets` ability, which is given alone. It is stored with the API it is
for (`--api-url`, `CORELOOM_UML_API_URL`, or the manifest's), HTTPS only (or `localhost`), and is
never sent to another one, even if `.coreloom/uml.json` names another API. It is never read from
`CORELOOM_UML_API_KEY`: the coding tool, and so the agent, sees its environment. The agent can
still read files you can read, this one included: in a sandboxed container, where the key is not
mounted, the servers that need values do not start.

## Settings

| Setting  | Read from, in order                                                          |
| -------- | ---------------------------------------------------------------------------- |
| API URL  | `--api-url`, `CORELOOM_UML_API_URL`, `.coreloom/uml.json`, then the instance `login` made the default. |
| API key  | `CORELOOM_UML_API_KEY`, then the key `login` stored for that instance, then the one `config set-key` stored for any. Never an argument. |
| Secrets key | `mcp run` only: the config file (`config set-key --secrets`), never the environment. |
| GitHub key | `github run` and `github credential` only: the config file (`login --github`), never the environment. |
| Source   | `--config` or `--project`, then `.coreloom/uml.json`.                        |
| Project  | `map push`, `check --requirements`, `check --conformance`: `--project`, then the manifest's project. |

`.coreloom/uml.json` holds the API URL, the conventions' id and the project's (a manifest written by
an older version may hold only one), the pulled generation, the hash of
each block written and the entries merged into each JSON settings file. It holds no secret: commit it so that `status` works for everyone.

Before version 0.6.0 it was `.coreloom-uml.json`, which every command still reads. `pull` moves it,
unless a file it wrote or a workflow of the repository installs an older CLI, which would not find it:
`pull` then names that file. Everyone who works in the repository needs 0.6.0 once it has moved.

## Exit codes

| Code | Meaning                                                                       |
| ---- | ----------------------------------------------------------------------------- |
| 0    | Success                                                                       |
| 1    | Error: network, refused key or map, unknown id, refused path, broken markers  |
| 2    | A block edited by hand was left as it was (`pull`) or found (`check`); a skill's folder left as it was (`skills add`) |
| 3    | `check`: a newer generation exists                                            |
| 4    | `check`: a managed block, or its file, is missing                             |
| 5    | `check --conformance`: a finding reaches the `--fail-on` level                |
| 6    | `check --requirements`: a `must` requirement's latest verdict fails the check |
