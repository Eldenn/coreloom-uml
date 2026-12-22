# GitHub CLI Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Attach `gh` to agent conventions from the catalog, have the development container install it, and let Coreloom UML sign it in as the owner.

**Architecture:** A `cli` tool kind for built-in tools drives what `sandbox.ts` renders. The API keeps one sealed GitHub user token per account and answers a token narrowed to one repository, to an API key bound to one project and that repository. `coreloom-uml` hands that token to one `gh` process, or to Git.

**Tech Stack:** AdonisJS 7 / Lucid / VineJS, zod, citty, React + TanStack Query, GitHub App user tokens.

**Spec:** `docs/specs/2026-12-22-github-cli-tool-design.md`

## Global Constraints

- `gh` is 2.108.0, `.deb`, SHA-256 amd64 `76a64c047e63e296c7dc193ec56918dd852b6da8f1dbeeab5e60eb1faed01b7f`, arm64 `dc79baf37de1cd59e48ea51176ab2e2f86822da14fc1f7aec7a9c5f6792843ac`.
- Rights asked: `contents`, `issues`, `pull_requests` write; `checks`, `actions`, `metadata` read. Never `workflows`.
- No GitHub token or API key in a log, trace, error, job, Redis, generated file, export, or container-wide variable. Only the narrowed token leaves the API.
- Everything new is behind the flag `agent-github` (default off) and `agent-tools`: 404 while either is off.
- A configuration without the tool renders the same bytes as before, but for the version.
- Code in English; kebab-case files in `apps/api`; exact versions; commits by Matthieu Chane, without any assistant credit.
- Tests never reach GitHub: swap `GithubApi` in the container.

## Review Focus

1. Two `gh` commands started at once while the token has expired: one refresh, both succeed (Task 4).
2. GitHub answers a refresh, but the row was deleted meanwhile (Disconnect): the row stays deleted and the new token is revoked (Task 4).
3. A repository renamed or removed from the App since the key was made: a clear error, never a wider token (Task 6).
4. Git asks the credential helper for another host, or for `store` / `erase`: it prints nothing (Task 7).
5. The instance is stopped when the container starts: the container starts, with a warning (Task 9).

## Files

| File | Responsibility |
| --- | --- |
| `apps/api/app/github/services/github-user-token.ts` (new) | Only code that seals, opens, refreshes the owner's token |
| `apps/api/app/github/controllers/github-agent-connection-controller.ts` (new) | Connect, show, disconnect |
| `apps/api/app/github/controllers/github-agent-token-controller.ts` (new) | Answers the narrowed token |
| `apps/api/app/github/models/github-user-token.ts`, `github-agent-key.ts` (new) | The two tables |
| `apps/cli/src/github.ts` (new) | `github run`, `github credential`, `login --github` |
| `packages/catalog/src/cli-tools.ts` (new) | The hand-picked list: tool and pinned install |
| `packages/catalog/src/tools.ts`, `render/sandbox.ts`, `render/render-agent-context.ts` | The kind and what it renders |
| `apps/web/src/github/agent-connection-section.tsx` (new) | The connection in Settings |

---

### Task 1: Prove what GitHub's documentation leaves open

Throwaway: a script in the scratchpad, nothing committed but the results. **It needs the owner**, who changes the App's rights on GitHub, accepts them, and authorizes once. The token stays in the script's memory.

- [ ] **Step 1:** Ask the owner to grant the rights above to the App, and to name a test repository.
- [ ] **Step 2:** Get a user token, narrow it with `POST /applications/{client_id}/token/scoped` (`target`, `repository_ids`, `permissions`), and check that another repository of the App answers 403 or 404 to a write.
- [ ] **Step 3:** Record `expires_at`; refresh the parent; check whether the narrowed token still works.
- [ ] **Step 4:** On a second narrowed token, `DELETE /applications/{client_id}/token` on the parent; if the narrowed one still works, `DELETE …/grant`. Record which one stops it.
- [ ] **Step 5:** With `GH_TOKEN`, run `gh issue create`, `git push` over HTTPS, `gh pr create`, `gh pr checks`. Check the author, then close and delete what was made.
- [ ] **Step 6:** From a container started with `--add-host=host.docker.internal:host-gateway`, `curl` the local API. Record the `HOST` it needs.
- [ ] **Step 7:** Write the results under "To prove first" in the spec. Commit `docs: record the GitHub token checks`.

**Stop and go back to the owner** when narrowing fails, nothing stops a narrowed token at once, or it lives longer than 8 hours. If a refresh kills narrowed tokens, Task 4 refreshes only an expired token.

### Task 2: Keep only the managed block in AGENTS.md

**Files:** `AGENTS.md:1-109`, `scripts/check-agent-files.mjs`, `CONTRIBUTING.md:34`, `docs/features.md`

- [ ] **Step 1:** Delete everything above `<!-- coreloom-uml:begin`, as `chore/trim-agents-md` (c61350e5) does. The file must start with that line and the block must stay byte for byte the same.
- [ ] **Step 2:** In `check-agent-files.mjs`, drop the two mentions of "AGENTS.md (Authorship)": the comment and the message state the rule themselves.
- [ ] **Step 3:** Read `CONTRIBUTING.md:34` and `apps/web/AGENTS.md` for references to a removed part and correct them.
- [ ] **Step 4:** Run `node scripts/check-agent-files.mjs` (exit 0) and `git diff --stat` (AGENTS.md: 109 deletions, 0 insertions).
- [ ] **Step 5:** Commit `docs: keep only the managed block in AGENTS.md`.

### Task 3: GitHub calls for the owner's token

**Files:** `apps/api/app/github/services/github-api.ts`, `constants/github.ts`, `services/github-app-manifest.ts`; test `apps/api/tests/unit/github/github-api-user-token.spec.ts`

**Interfaces — Produces:**
```ts
type GithubUserTokens = { accessToken: string; expiresAt: Date; refreshToken: string; refreshExpiresAt: Date }
exchangeCodeForTokens(config: GithubAppConfig, code: string): Promise<GithubResult<GithubUserTokens>>
refreshUserTokens(config: GithubAppConfig, refreshToken: string): Promise<GithubResult<GithubUserTokens>>
narrowUserToken(config: GithubAppConfig, accessToken: string, repository: { id: number; owner: string }): Promise<GithubResult<{ token: string; expiresAt: Date | null }>>
revokeAuthorization(config: GithubAppConfig, accessToken: string): Promise<GithubResult<unknown>>
export const GITHUB_AGENT_PERMISSIONS // the rights of Global Constraints
```

- [ ] **Step 1:** Failing tests with `fetch` stubbed: an answer without `refresh_token` is `Denied` (an App whose tokens never expire is refused); `bad_refresh_token` in a 200 is `Denied`; a 503 is `Unreachable`; the narrowing body is exactly `{ access_token, target, repository_ids: [id], permissions: GITHUB_AGENT_PERMISSIONS }`; an answer whose `repositories` is not that one repository is `Denied`.
- [ ] **Step 2:** `cd apps/api && node ace test unit --files github-api-user-token` fails.
- [ ] **Step 3:** Implement. `revokeAuthorization` uses the call Task 1 found sufficient. The manifest asks for `GITHUB_AGENT_PERMISSIONS`; `installationToken` keeps asking for `contents: read` only.
- [ ] **Step 4:** Tests pass, `github-app-settings` too. Commit `feat(api): GitHub user tokens that can be refreshed and narrowed`.

### Task 4: Keep and refresh the token, connect and disconnect

**Files:** migration `<timestamp>_create-github-agent-tables.ts`; the model, service and connection controller above; `services/github-state.ts`, `github-webhook.ts`, `github-app-manifest.ts` (`removeRegistration`); `account/controllers/delete-account-controller.ts`; `packages/feature-flags/src/flags.ts`; `start/routes.ts`; tests `tests/functional/github/github-agent-connection.spec.ts`

**Tables:** `github_user_tokens` (`user_id` unique, cascade; `github_user_id`, `github_login`, `sealed_tokens`, `version`, timestamps). `github_agent_keys` (`token_id` unique, FK `auth_access_tokens`, cascade; `project_id`, cascade; `repository_id` bigint, `repository_owner`, `repository_name`).

**Interfaces — Produces:**
```ts
saveUserTokens(user: User, account: { id: number; login: string }, tokens: GithubUserTokens): Promise<void>
withUserToken<T>(user: User, use: (accessToken: string) => Promise<T>): Promise<T | GithubUserTokenProblem>
forgetUserTokens(user: User): Promise<void>
type GithubUserTokenProblem = { problem: 'not_connected' | 'reconnect' | 'unreachable' }
```
Routes, session only: `GET /github/agent-connection` → `{ available, login, missingPermissions: string[] }`; `POST …/start` → `{ url }`; `POST /github/agent-connection` `{ code, state }`; `GET …/repositories` → `{ data: { id, owner, name }[] }`; `DELETE`.

- [ ] **Step 1:** Failing tests: flag off is 404 on each route; a `state` made for the code maps connection is refused here, and the reverse; no answer and no log line holds a token (`tests/helpers/leaks.ts`); a sealed row copied to another account does not open; two calls at once on an expired token refresh once; a refresh finishing after Disconnect leaves no row and revokes the new token; a refused refresh answers `reconnect`; an unreachable GitHub keeps the row; disconnecting, deleting the account, removing the App and the `github_app_authorization` webhook each remove it.
- [ ] **Step 2:** They fail.
- [ ] **Step 3:** Implement. Seal with `agentSecrets`, purpose `github-user-token:<userId>`; without its keys, 503. One refresh at a time through a Redis lock like `withClaudeLock`, then `UPDATE … WHERE version = <read>`. Refresh 5 minutes before the end. The `state` carries which connection it is for.
- [ ] **Step 4:** Tests pass. Regenerate `apps/api/.adonisjs/client/registry`. Commit `feat(api): keep the owner's GitHub authorization for their agents`.

### Task 5: A key for one project and one repository

**Files:** `api-tokens/constants/api-token.ts`, `controllers/api-tokens-controller.ts`, `serializers/api-token-serializer.ts`, `cli-logins/*`; `apps/web/src/routes/_authed.cli.login.tsx`, `apps/web/src/lib/cli-login.ts`, `messages.ts`; tests `cli-logins.spec.ts`, `api-tokens.spec.ts`

**Interfaces — Produces:** `ApiTokenAbility.Github = 'github'`. `POST /cli/logins` takes optional `github: { projectId }`. `PUT /cli/logins/:userCode` takes `github: { repositoryId, gitName, gitEmail }` when it was asked for. `collect` answers `git: { name, email }` beside `secret`.

- [ ] **Step 1:** Failing tests: `github` cannot be created by `POST /account/api-tokens` (422); a login for another account's project cannot be approved (404); a repository the connection does not reach is a 422; the key holds `['github']` alone and its `github_agent_keys` row; it gets 403 from `GET /projects` and `/mcp`; a name or email with a line break is a 422; an ordinary login is unchanged.
- [ ] **Step 2:** They fail.
- [ ] **Step 3:** Implement the API. The key and its row are made in one transaction. The Redis login holds ids, name and email, never a token.
- [ ] **Step 4:** Implement the page: with a GitHub login it names the project, asks for the repository (`SelectField`), the commit name and email prefilled from the account, says what the agent will be able to do, and links to Settings when GitHub is not connected.
- [ ] **Step 5:** Playwright spec `e2e/cli-login-github.spec.ts`: approve, not connected, error; axe clean. All pass. Commit `feat: approve a GitHub key for one project and repository`.

### Task 6: Answer the narrowed token

**Files:** `github-agent-token-controller.ts`, `start/routes.ts`, `start/limiter.ts`, `agent-configs/constants/agent-tools.ts`; test `tests/functional/github/github-agent-token.spec.ts`

**Interfaces — Produces:** `POST /github/agent-token`, no body, API guard → `{ token, expiresAt, repository: 'owner/name' }`, `Cache-Control: no-store`.

- [ ] **Step 1:** Failing tests: a session, or a `read`, `write` or `secrets` key, is refused; 404 when the project left its conventions, `github-cli` was detached, or a flag is off; 409 `reconnect` without a usable connection; 422 when GitHub no longer lets the repository be narrowed; 502 when GitHub is unreachable; 403 over plain HTTP but from a local host; 429 past 60 a minute per account; the project following another repository changes nothing; the log line holds ids only.
- [ ] **Step 2:** They fail.
- [ ] **Step 3:** Implement: `overTls`, `github_agent_keys` by the current token's id, `withUserToken` then `narrowUserToken`. Add `host.docker.internal` to `AGENT_TOOL_VALUES_LOCAL_HOSTS`.
- [ ] **Step 4:** Pass. Regenerate the registry. Commit `feat(api): answer a GitHub token narrowed to one repository`.

### Task 7: The CLI commands

**Files:** `apps/cli/src/github.ts`, `index.ts`, `settings.ts`, `tools-api.ts`, `browser-login.ts`; test `apps/cli/test/github.test.ts`

**Interfaces — Produces:** `coreloom-uml login --github`, `coreloom-uml github run <command> [args…]`, `coreloom-uml github credential <get|store|erase>`. Configuration gains `githubKey`, `githubApiUrl`; `gitconfig` is written beside it, mode 0600.

- [ ] **Step 1:** Failing tests, with the fixture server: `run` gives `GH_TOKEN` to the child only, removes an inherited `GITHUB_TOKEN`, passes arguments unchanged and answers its exit code; `credential get` for `host=github.com`, `protocol=https` prints `username=x-access-token` and `password=…`; any other host or protocol, `store` and `erase` print nothing and exit 0; the key goes only to `githubApiUrl`, whatever the manifest says; no message holds the key or token; `login --github` without a project in the manifest says to pull for one; the name and email reach `gitconfig` escaped.
- [ ] **Step 2:** `pnpm --filter @coreloom-uml/cli test` fails.
- [ ] **Step 3:** Implement. `isSecureUrl` accepts `host.docker.internal` too. Nothing is cached: each command asks for its token.
- [ ] **Step 4:** Pass. Commit `feat(cli): run gh and Git with a token from Coreloom UML`.

### Task 8: The `cli` tool kind

**Files:** `packages/catalog/src/tools.ts`, `cli-tools.ts`, `index.ts`, `roles/tools.ts`, `render/render-agent-context.ts`; `apps/api` `agent-tools.ts`, `agent-config-tool.ts`, `agent-configs-input.ts`; tests beside each

**Interfaces — Produces:**
```ts
ToolKind.Cli = 'cli'                       // AgentTool variant: ToolBase only, env always []
GITHUB_CLI_TOOL: AgentTool                 // slug 'github-cli', source builtin
type CliInstall = { version: string; deb: Record<'amd64' | 'arm64', { url: string; sha256: string }> }
CLI_INSTALLS: Readonly<Record<string, CliInstall>>   // by slug
```
Instructions, exact: `Use gh for issues, pull requests and whether CI passed. In the development container it is already signed in, for this repository only: never run gh auth login. The logs of a CI job and changes to .github/workflows are out of reach there.`

- [ ] **Step 1:** Failing tests: a `cli` tool of another source or an unknown slug is refused; `mcpServers` and `toolHosts` give nothing for it; the `Tools` section reads ``- **GitHub CLI** (command `gh`).`` then the instructions, and no MCP introduction when it is alone; a role's tool matrix shows it as an instruction, never enforced; `POST …/tools { builtin: 'github-cli' }` attaches it, 422 with `agent-github` off or without `API_URL`; typing a custom `cli` tool is a 422; `launch` answers 404 for it; an export and import keeps what it does for the other built-in tool.
- [ ] **Step 2:** They fail.
- [ ] **Step 3:** Implement. The built-in check becomes membership in the built-in list. Every `kind !== McpStdio` and `kind !== Api` test found by `git grep` is reread for the third case.
- [ ] **Step 4:** Pass with `check-types` on every package. Commit `feat: a command line tool can be attached to agent conventions`.

### Task 9: The container

**Files:** `packages/catalog/src/render/sandbox.ts`, `render-agent-context.ts`, `version.ts`, `package.json`; `apps/api` `agent-context.ts`; tests `sandbox.test.ts`, `render-agent-context.test.ts`

**Interfaces — Consumes:** `CLI_INSTALLS`. **Produces:** `SandboxInput` gains `cliTools?: readonly string[]` and `instance?: { host: string; port: number; url: string }`; the render input gains `apiUrl?: string`, stored in a generation only when the tool is attached.

- [ ] **Step 1:** Failing tests: without the tool, both files are byte for byte today's; with it, `postCreateCommand` checks the SHA-256 of the machine's architecture before `dpkg -i`, installs `@coreloom-uml/cli` at `GITHUB_CLI_VERSION_NEEDED`, writes `/usr/local/bin/gh` as `exec coreloom-uml github run /usr/bin/gh "$@"`, and sets for `https://github.com` in the system Git configuration an empty helper then `!coreloom-uml github credential`, plus an `include.path` to the CLI's `gitconfig`; the named volume is on `/home/node/.config/coreloom-uml` and given to `node`; the instance is allowed on its port only; an instance on a loopback address becomes `host.docker.internal` with `--add-host=host.docker.internal:host-gateway` and `CORELOOM_UML_API_URL`; one that does not resolve warns and goes on; `network: none` installs nothing and the recommendation says so; an `apiUrl` that is not a plain host and port renders no rule.
- [ ] **Step 2:** They fail.
- [ ] **Step 3:** Implement. Bump `CATALOG_VERSION` and the package's version to 0.30.0. `GITHUB_CLI_VERSION_NEEDED` is the version the CLI's changeset gives (0.4.0; check it against PR #335 first).
- [ ] **Step 4:** `pnpm --filter @coreloom-uml/catalog test` and `test:e2e` pass; `bash -n` accepts the script.
- [ ] **Step 5:** Start a container from the rendered files, with the CLI from `pnpm pack` in place of npm's: "Firewall ready", `gh --version` is 2.108.0, `https://example.com` blocked, `sudo -n true` fails, and it starts with the instance stopped. Commit `feat(catalog): install the GitHub CLI in the development container`.

### Task 10: The web app

**Files:** `agent-connection-section.tsx`, `apps/web/src/lib/github.ts`, `routes/` GitHub callback, `agent-config-tool-picker.tsx`, `agent-config-tools.tsx`, `lib/agent-tool-fields.ts`, `messages.ts`; tests `agent-tool-fields.test.ts`, `e2e/github-agent.spec.ts`

- [ ] **Step 1:** Failing Playwright spec: the picker lists GitHub CLI and attaches it; it is absent with the flag off; the tool's card says to connect GitHub when it is not; Settings connects, shows the login, lists missing rights with a link to the App's page, and confirms Disconnect (saying that it also stops the code maps' connection when Task 1 found that the whole authorization is revoked); loading and error states; axe clean in both themes.
- [ ] **Step 2:** It fails.
- [ ] **Step 3:** Implement with coreloom-ui components and `messages.ts` in `en` and `fr`.
- [ ] **Step 4:** Pass; check both screens in a browser at phone width too. Commit `feat(web): connect GitHub for agents and attach its CLI`.

### Task 11: Documentation, generated files, whole check

- [ ] **Step 1:** `docs/features.md`: the connection, the App's rights, and the rules the removed part of AGENTS.md held for these tokens. `docs/deploying.md`: `API_URL` is needed. `apps/cli/README.md`: the commands.
- [ ] **Step 2:** `.changeset/github-cli-tool.md`: minor for the API, the web app and `@coreloom-uml/cli`.
- [ ] **Step 3:** With the owner: turn the flag on, attach the tool to this repository's conventions, generate, `coreloom-uml pull`. AGENTS.md then holds the new block and nothing above it. Commit the files `.coreloom-uml.json` lists.
- [ ] **Step 4:** With the owner, in the real container: `coreloom-uml login --github`, open an issue, push a branch, open a pull request, all in the owner's name; a push to another repository fails; Disconnect stops `gh`.
- [ ] **Step 5:** `pnpm lint && pnpm check-types && pnpm test`, then the web screens. Commit `docs: the GitHub CLI tool`.

## Order

Task 1 first: it may stop everything. Task 2 is independent. Tasks 3 to 7 follow each other, 8 needs only the flag of Task 4, 9 needs 7 and 8, 10 needs 4 and 8.

The pinned CLI is on npm only after the release that follows the merge. Until then a container created with the tool fails on that install: the flag stays off elsewhere, and the final check uses the packed CLI.
