---
'@coreloom-uml/api': minor
---

Behind the new `requirement-verdicts` flag (with `design-records` and `code-maps`), a project's requirements can be linked to nodes of its code graph by code key: the owner's own model proposes the nodes from the graph's structure (`POST /requirements/:id/code-links/proposals`, no source code read), and the owner confirms, dismisses or adds links by hand. A link whose node leaves the newest map is marked orphaned, and the design review reports `unlinked_requirement` for a `must` functional requirement without a confirmed link.
