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

- `nest/`: a NestJS app written for these tests (no licence question), shaped like one the Nest
  CLI creates: `src/main.ts` (a global prefix), `src/app.module.ts` (an `APP_GUARD` provider),
  feature folders with their module, controller, service, TypeORM entity, class-validator DTOs
  and guards, a bull processor and the service that adds jobs to its queue, and a class that
  reads and writes through `dataSource.getRepository` (`src/articles/articles.stats.ts`).
- `prisma/`: a package with a `prisma/schema.prisma` written for these tests: models, `@map` and
  `@@map`, native types, an enum, one-to-one, one-to-many and an implicit many-to-many relation,
  a view, an `Unsupported` type and comments; and the code that reads and writes them through
  the client (`src/`: a `new PrismaClient()`, a `$transaction` callback, decoys).
- `monorepo/`: an AdonisJS app (`apps/admin`) and a NestJS app (`apps/shop`), each holding a
  decoy of the other framework's code that its own reader must not read; a library of DTOs that
  declares `class-validator` only (`packages/dto`, imported by the shop through its tsconfig
  `paths` and the library's barrel: a workspace dependency on it would make the import read as a
  package's); and a library that needs no framework (`packages/shared`).
- `express/`: an Express app, a framework no reader knows: it gets the generic level only.

None of them is compiled, linted or installed.
