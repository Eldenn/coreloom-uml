# Fixtures

- `adonis/`: part of this repository at commit `3af9b7c`, copied as it was, never compiled or
  linted: the root and `apps/api` manifests, `apps/api/start/routes.ts` (whole) and
  `start/kernel.ts`, the domains `app/architectures/` and `app/projects/`, the auth middleware,
  the user model, `app/shared/authorization/assert-owner.ts`, the job
  `app/jobs/refresh-skills_job.ts` and the controller that dispatches it, and six migrations
  (the users, architectures and projects tables and the changes made to them later). They are the
  files of `packages/codemap/fixtures/adonis-graph.json` (graphify's graph of them, which the
  tests read as the base map) plus what the readers need beside.
- `adonis-routes.json`: what AdonisJS itself lists for that `routes.ts`, printed once from
  `apps/api` at the same commit:

  ```sh
  node ace list:routes --json > packages/code-extract/fixtures/adonis-routes.json
  ```

  The route test compares every verb, path, controller and method the extractor reads from
  `adonis/apps/api/start/routes.ts` with it.

When `routes.ts` is copied again, print the list again from the same commit.
