# GitHub CLI as an attachable tool, signed in by Coreloom UML

Status: approved by the owner on 2026-12-22.

Each choice is marked **[owner]** (decided by the owner) or **[proposed]** (a call made in this
document, open to correction).

## Why

The owner's agents create and manage issues and open pull requests. Each time the generated
development container is installed, `gh` is missing and must be installed and signed in by hand.

## Goals

- `gh` is in the tool catalog and attaches to agent conventions like any other tool. **[owner]**
- A container created from conventions that hold it has `gh` ready. **[owner]**
- Coreloom UML manages the GitHub connection: no `gh auth login`. **[owner]**
- Issues and pull requests are created in the owner's name, not the App's. **[owner]**
- Adding another command line tool later is one more entry in a list. **[owner]** asked for "other
  useful tools"; which ones is decided once this one works.

## Non-goals

- A command line tool typed by the owner with its own install command: free text would run as root
  before the firewall is up.
- Installing `gh` outside the container, or changing how the owner's own `gh` signs in.
- GitHub Enterprise Server, GitLab.
- Limiting which `gh` commands an agent may run. The token's rights are the limit.

## What would make it a failure

- A GitHub token in the repository, a generated file, a log, or an environment variable set for the
  whole container.
- An agent of one project obtaining a token for another project's repository.
- A container that stops starting because Coreloom UML is unreachable. (It already needs GitHub to
  start, for the firewall's address ranges.)

## How it works today

- A tool is an MCP server or an HTTP API (`packages/catalog/src/tools.ts`). There is no kind for a
  command line tool. One built-in tool exists, attached by slug.
- `packages/catalog/src/render/sandbox.ts` renders the container. It installs packages before the
  firewall starts, and the firewall lets GitHub's web, API and Git ranges through unless the
  `security.network` rule is `none`.
- The GitHub App only reads contents. The user token of a connection is revoked at once; only the
  list of repositories is kept. A project follows at most one repository.
- The CLI's `login` gives a `read` or `write` key. `secrets` keys are created by hand.

## Approaches

1. **A `cli` tool kind with a hand-picked list (chosen).** Pinned, checked and described by us.
   Cost: schema, API, screen and renderer all change, and a new tool needs a release.
2. A ready-made rule. Smallest change, but the tool is not in the catalog, which is what was asked.
3. A free command typed by the owner. Most flexible, but runs arbitrary text as root.

For the identity: a token of the owner (chosen), or the App's installation token, which stores
nothing but signs everything as a bot.

## Design

### 1. The tool

- New `ToolKind.Cli`, for built-in tools only. The attached tool holds a slug, a name and
  instructions. How it is installed (version, checksums) lives in a constant of the catalog, never
  in a row or an input. **[proposed]**
- First entry: slug `github-cli`. It appears in the tool picker next to Coreloom UML. As for the
  other built-in tool, only its instructions can be changed.
- The `Tools` section of AGENTS.md says to use `gh` for issues, pull requests and whether CI
  passed, and that sign-in is handled. The logs of a CI job are left out: GitHub serves them from
  storage hosts the firewall blocks. **[proposed]** A CLI is not an MCP server, so nothing goes in the tools' MCP settings.
- Per-role tool restrictions do not apply to it: it is a shell command. The roles screen says so.

### 2. The container

Before the firewall starts, when `github-cli` is attached:

- Install `gh` 2.108.0 (current stable, a security release) from GitHub's `.deb`, for amd64 or
  arm64, checked against the SHA-256 written in the catalog. A mismatch stops the creation.
- Install `@coreloom-uml/cli` at an exact version that has the commands below.
- Put a `gh` wrapper first on the `PATH`, and a Git credential helper for `https://github.com` only.
- Mount a named volume for the CLI's configuration, so a rebuild keeps its sign-in. **[proposed]**
- Let the instance's API through the firewall, on its port only: a new kind of rule, since today's
  list holds addresses without ports. Its address comes from the instance's settings (`API_URL`,
  optional today, becomes required for this feature), validated, never from text typed in the
  conventions. When it does not resolve, the start warns and goes on without it.

A failed download stops the container's creation with a clear message, never a later start.

With `security.network` at `none`, `gh` is not installed and the recommendation says why.

**Local instance.** `localhost` in the container is the container itself. For an instance on a
loopback address, the container reaches the host as `host.docker.internal`, on the API's port only.
The API and the CLI each accept plain HTTP for `localhost` only: both must accept that name too,
the CLI must use it in place of the manifest's `localhost` address, and the API must listen on an
address the container reaches. To be checked on the owner's WSL2 machine.

Git remotes must use HTTPS: the firewall blocks SSH.

### 3. Connecting GitHub in Coreloom UML

- The GitHub App needs write access to contents, issues and pull requests, and read access to
  checks and Actions. Not `workflows`: pushing a change to `.github/workflows` is refused.
  **[proposed]**
- New Apps get these rights from the manifest. For an existing App, the owner changes them on
  GitHub, then accepts them for each installation; the screen explains it while they are missing.
- "Let my agents act on GitHub" is an explicit action, separate from the existing connection, which
  keeps storing no token. **[proposed]**
- Its result, a user token (8 hours) and its refresh token (6 months), is stored in one row per
  account, sealed by the `agentSecrets` encrypter and bound to the account. Only one service opens
  it. It is never answered, logged, traced, queued or exported.
- A refresh token works once. Refreshes of one account run one at a time, and the new pair is
  written only over the version that was read.
- Disconnecting revokes the whole GitHub authorization, so tokens already given out stop too, and
  deletes the row. So do deleting the account and removing the App. A revocation made on GitHub
  deletes the row through the webhook or, on an instance GitHub cannot reach, at the next refused
  call. An expired or refused refresh asks the
  owner to connect again.

### 4. Giving a token to the container

- A new API key ability, `github`, given alone and bound to one project and one repository. The
  owner creates it from the container with `coreloom-uml login --github`, approved on the existing
  web page, where the owner picks the repository among those the connection reaches. It lasts 90 days, like the CLI's other sign-in, and is revocable. **[proposed]**
- With it, the CLI asks for a token. The API checks that the project still follows conventions
  holding `github-cli`, and answers a token narrowed to the repository recorded in the key and to
  the rights above. Neither the caller nor the repository the project follows changes it: a `write`
  API key can change what a project follows, so an agent could have reached another repository.
  Another repository means signing in again. Code maps and E2B are not needed. **[proposed]**
- The same page gives the name and email commits carry, prefilled from the account and editable.
  The CLI writes them to the container's own Git configuration, never to a committed file; an
  identity set in the repository's local configuration wins. **[proposed]**
- The wrapper gives the token to the one `gh` process it starts, as `GH_TOKEN`. The Git helper
  answers it to Git. Neither writes it to disk.
- The route is limited per account, requires TLS outside a local instance, and logs ids only.

Everything is behind a new feature flag, `agent-github`, on top of `agent-tools`, except seeing and
ending a stored connection: turning a flag off must not trap it.

## What the owner accepts

- The agent runs as the same user as the CLI. It can read the key and the tokens it obtains. What
  bounds it: one repository, the rights above, and revocation.
- Revoking the key or detaching the tool stops new tokens at once. One already given out works until
  it expires, 8 hours at most. Disconnecting GitHub stops everything at once.
- Write access to contents allows a push to any branch. Protecting `main` is GitHub's job.
- The owner cannot approve these pull requests: they are the owner's.
- This changes two rules held so far: the server stores no GitHub token, and the App only reads.
  They sat in the hand-written part of AGENTS.md, which the same pull request removes **[owner]**:
  the new rules are written in `docs/features.md` and beside the code they bind.

## To prove by the owner, in the app

GitHub's documentation does not settle these. The owner chose to check them in the finished app
rather than beforehand, so the code gives no token when GitHub's answer does not confirm its limits:

1. `POST /applications/{client_id}/token/scoped` narrows a GitHub App user token to one repository.
2. A narrowed token's lifetime, and whether it survives the refresh of the token it came from.
3. Revoking the authorization stops a narrowed token at once.
4. `gh issue create`, `gh pr create`, `gh pr checks` and `git push` work with it, in the owner's name.

If 1 or 3 fails, or a narrowed token lives longer than 8 hours, the design comes back to the owner:
no unrestricted token is sent to a container.

## Delivery

1. The connection, the key and the token route, with the CLI commands. CLI published.
2. The `cli` kind, the container and the picker.
3. The checks above, by the owner, with the local instance reached from a container.

## Checks

- Catalog: the rendered container with and without the tool, and with `network: none`; a checksum
  for each architecture; a configuration without the tool renders the same bytes as before.
- API: another account's project, a key of another project or repository, a project that left the conventions,
  a detached tool, two refreshes at once, a refused refresh, a revoked authorization.
- No token or key in a log, an error, a generated file or an export.
- By hand: create the container on the owner's machine, then open an issue and a pull request.

## Left to the builder

Names of tables, routes and CLI commands; the picker's layout; error wording; where the wrapper
and the volume live.
