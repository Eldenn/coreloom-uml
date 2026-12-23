# Deploying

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

## Continuous deployment

`.github/workflows/deploy-staging.yml` calls a Coolify deploy webhook after
CI passes on `main` (or on manual `workflow_dispatch`); Coolify then rebuilds
and rolls the staging stack. It is a no-op until two repository secrets are
set — `COOLIFY_WEBHOOK_URL` and `COOLIFY_WEBHOOK_TOKEN` — so a fresh clone
stays green. Create the webhook on the Coolify Docker Compose resource and
paste its URL + an authorized API token into
**Settings → Secrets and variables → Actions**.

## Releases and production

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

## Observability (SigNoz)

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

## GitHub for coding agents

Off by default: the `agent-github` flag, on top of `agent-tools`, lets owners attach the GitHub CLI to
their agent conventions ([how it works](features.md#github-app-private-repositories-pushes)). Before
turning it on:

1. **`API_URL` on the `api` service**: the API's public address. Attaching the tool answers 422
   without it, except in development, where it defaults to `http://localhost:<PORT>`. The development container signs in through it, so it must be `https`, or
   `http://localhost:<port>` for an instance on your own machine; with any other address the
   container is generated without access to the instance. The staging and production compose files set
   it. A generation keeps the address it was made with: generate again after changing it.
2. **`AGENT_SECRETS_ENCRYPTION_KEYS` on the `api` service**: it seals the owners' GitHub
   authorizations as well as the values of agent tools. In production, connecting answers 503 without
   it. The first key seals and all of them open: rotate by putting the new one first. Owners whose
   authorization was sealed with a key you remove have to connect again. Without any key, owners can
   still disconnect, but have to end the authorization on GitHub themselves.
3. **A GitHub App with the agents' rights.** One made before keeps its read-only rights:
   [give it the new ones](features.md#github-app-private-repositories-pushes) on GitHub. Its user
   access tokens must also expire: that is an option in the App's settings on GitHub. An App whose
   user tokens never expire gets no refresh token, and cannot be connected for agents (422).
4. **`@coreloom-uml/cli` on npm, at the version the container installs**
   (`GITHUB_CLI_VERSION_NEEDED` in `packages/catalog/src/version.ts`, 0.4.0 today). Until it is
   published, creating a container with the tool fails: check with
   `npm view @coreloom-uml/cli@0.4.0 version`.

**An instance on your own machine** is `host.docker.internal` for a container, so an API that listens
on `localhost` alone may not answer it. Set `HOST=0.0.0.0` in the API's environment; the
tool's card says so when it is needed. The whole API, sign-in included, is then open to your local network,
over plain HTTP: do it on a network you trust, or close the port to other machines with your firewall.

## Staging on Coolify

`infra/docker-compose.staging.yml` deploys the whole stack (Postgres, Redis,
one-shot migrations, API, the `queue:work` worker, web, `bull-board`, Mailpit,
and a bundled SigNoz — ClickHouse, ZooKeeper, the SigNoz app and its OTel
collector) as a single Coolify **Docker Compose** resource. It is a
click-through staging topology, not production: single instance, cookie-based
sessions, in-memory rate limiter, containerised Postgres, Mailpit instead of a
real SMTP provider.

> **Known risk, not fixed:** Coolify v4 (v4.7.9 at least) gives every service of a Docker Compose
> resource all of the resource's variables, so the workers that read untrusted content receive
> secrets they do not need. Read [`infra/coolify-environment.md`](../infra/coolify-environment.md)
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

## Production on Coolify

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
> Coolify v4 (see [`infra/coolify-environment.md`](../infra/coolify-environment.md)). The project is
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
