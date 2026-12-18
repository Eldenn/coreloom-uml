# Fixtures

Real `graph.json` files written by graphify (`graphifyy` 0.9.108 from PyPI), read by the tests.
graphify ran without any model, so that it only parses code:

```sh
GRAPHIFY_BACKEND=none GRAPHIFY_QUERY_LOG_DISABLE=1 graphify update . --no-cluster
GRAPHIFY_BACKEND=none GRAPHIFY_QUERY_LOG_DISABLE=1 graphify cluster-only . --no-viz --no-label
```

- `adonis-graph.json`: this repository's `apps/api` and `packages/uml`, reduced to the code
  nodes of `start/routes.ts`, `app/architectures/`, `app/projects/`, `app/shared/authorization/`,
  `app/jobs/refresh-skills_job.ts`, `app/skills/services/skills-catalog.ts` and
  `commands/skills-refresh.ts`, plus the outside packages and decorator names they point to, and
  the links between all of these. Everything else graphify wrote is left as it was.
- `frameworks-graph.json`: the small project in `frameworks/` (Express, NestJS, BullMQ, an
  AdonisJS command and job), as graphify wrote it. Its sources are never compiled or linted.

Regenerate them when the importer moves to a newer graphify, and update the tests with what
changed.

## `coreloom-uml-map.json.gz`

A version 2 map of this whole repository at commit `c999728`, gzipped (about 11,000 nodes and
39,000 edges, 760 KB): graphify's graph of a clean copy of the repository, then our extractor
(`packages/code-extract`) on the same copy, as the GitHub import's `EXTRACT` line runs it. The
`code-graph-levels` tests read it as "this repository". Its `contentHash`es are the extractor's
plain sha256 (the API keys them per project only when it stores a map). To regenerate it, from
the repository root, with graphify 0.9.108 (`uvx --from graphifyy==0.9.108 graphify` when it is
not installed):

```sh
mkdir -p /tmp/coreloom-map/repo
git archive <commit> | tar -x -C /tmp/coreloom-map/repo
(cd /tmp/coreloom-map/repo &&
  GRAPHIFY_BACKEND=none GRAPHIFY_QUERY_LOG_DISABLE=1 graphify update . --no-cluster --force &&
  GRAPHIFY_BACKEND=none GRAPHIFY_QUERY_LOG_DISABLE=1 graphify cluster-only . --no-viz --no-label)
pnpm --filter @coreloom-uml/code-extract build
node packages/code-extract/dist/code-extract.mjs /tmp/coreloom-map/repo \
  /tmp/coreloom-map/repo/graphify-out/graph.json packages/codemap/fixtures/coreloom-uml-map.json.gz
```

(The bundle refuses to overwrite a file: delete the old fixture first.) Then update the tests of
`src/code-graph-levels.test.ts` with what changed in the repository.
