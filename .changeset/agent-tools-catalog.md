---
'@coreloom-uml/api': patch
---

A tool catalog for agent conventions, fed by a weekly read of the official MCP registry (`node ace tools:setup`, `TOOLS_REFRESH_ENABLED`): every server's latest version becomes a tool (a remote server, or an npm, PyPI or OCI package pinned to its version) or is kept with the reason it cannot. The admin approves or rejects each version and can block a server; owners list the approved tools (`GET /tools`, behind `agent-tools`) and attach one to a convention with `{ catalogTool }`.
