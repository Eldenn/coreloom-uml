---
'@coreloom-uml/api': minor
---

Behind the `code-graph` flag, the owner's own model gives each business module and each process of a code graph a readable name and one sentence, written from the graph's structure only (never source code), one batch of keys a request (`POST /code-maps/:id/graph/texts`). Texts are kept by code key in the project, so they outlive every map; one whose structure changed reads as stale and is offered again, and the owner's own edit (`PATCH /code-graph-texts/:id`) is never replaced by the model. `GET /code-maps/:id/graph/texts` reads them.
