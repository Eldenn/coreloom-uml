---
'@coreloom-uml/api': minor
---

Behind `requirement-verdicts`, `GET /projects/:id/requirements/status` answers each requirement of a project with its latest stored verdict (commit, stale, resolution, evidence pointers), for CI, and the MCP server lists `list_requirement_status` and `requirements_for_paths` (the requirements whose confirmed code links point under the files an agent changes), plus `list_processes` (the code graph's processes by module, behind `code-graph`). Diagram conformance is deprecated: `GET /projects/:id/code-maps/conformance`, `get_code_conformance` and `list_undocumented_processes` keep answering as before and, while `requirement-verdicts` is on, add a `deprecation` field (with `Deprecation`, `Sunset` and `Link` headers on the route, and descriptions starting with "Deprecated:" on the tools). Calls to them are counted per account, and the Design tab tells the owner when their CI or agents still call them.
