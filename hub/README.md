# Coreloom UML, as an app of Coreloom Hub

[Coreloom Hub](https://github.com/Eldenn/coreloom-hub) installs Coreloom UML on a machine that runs
Docker, with Coreloom Auth to sign people in. `coreloom.yaml` says what the app is, and `compose.yaml`
how to run it. Each release fills in its version and the fingerprints of its images
(`scripts/render-hub-release.sh`), and the Hub copies both files into its catalog.

| Container | What it does |
| --- | --- |
| `web` | The pages, and the API behind them under `/api` and `/auth`: the only one with an address |
| `api` | The API. It brings the database to its version when it starts |
| `worker` | The jobs: imports, weekly reads of the catalogs, webhooks, runs of a model |
| `postgres`, `redis` | The data; the jobs and the sessions |

Not there yet: the skill scanner and tagger, and the convention tests. The pages that need them say
that they are not available. Without an E2B key, the same goes for what runs in a sandbox.

`sh scripts/test-hub.sh` builds the images and starts them with these files.
