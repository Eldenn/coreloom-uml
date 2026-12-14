---
'@coreloom-uml/api': minor
---

Behind the new `code-graph` flag, a code map imported from GitHub also holds the routes, tables, columns, models, validators, jobs and outside services of an AdonisJS app, read by an extractor that runs in the import's sandbox. Every import now cuts its sandbox off the network before graphify reads the clone.
