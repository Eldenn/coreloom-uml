---
'@coreloom-uml/api': minor
---

Behind the `code-graph` flag, each code map gets a code graph built without a model (the applications, libraries, workers, stores and outside services, each application's modules, their entities and their processes as trees of calls), stored beside the map and read one level at a time with `GET /code-maps/:id/graph` and `GET /code-maps/:id/graph/nodes?key=`.
