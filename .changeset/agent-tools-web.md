---
'@coreloom-uml/web': minor
'@coreloom-uml/api': patch
---

Tools on agent conventions, behind `agent-tools`. A **Tools** card attaches Coreloom UML's own server, an approved catalog server or your own (local or remote MCP server, HTTP API), and takes each variable's value in a masked field: only its last characters are shown again. A generation lists the tools it was made with and opens the files that declare each one (`GET /agent-configs/:id/generations/:generationId` now answers `tools`). Admins review the catalog on a new **Tool catalog** page (approve or reject a version, block a server, read the registry now). API keys get a **Secrets** ability, given alone, for the CLI to fetch values when it starts a server.
