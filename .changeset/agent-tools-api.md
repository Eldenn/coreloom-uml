---
'@coreloom-uml/api': patch
---

Agent conventions can hold tools (MCP servers and HTTP APIs), behind the `agent-tools` flag: attach Coreloom UML's own server or type one, save the values their variables need (sealed with `AGENT_SECRETS_ENCRYPTION_KEYS`, never shown again), and every generation writes them into each coding tool's settings. A new `secrets` ability, given alone to an API key, lets the CLI read those values when it starts a server.
