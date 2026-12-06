---
'@coreloom-uml/api': patch
---

`dev:all` no longer rebuilds the Docker workers' images at every start, which filled the build cache; `infra:build` rebuilds them on demand.
