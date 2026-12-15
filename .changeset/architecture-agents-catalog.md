---
---

The catalog (0.27.0) writes, right after the architecture model at the top of the `Architecture` section of AGENTS.md, the rule that tells a coding agent to call `propose_architecture_change` before opening a pull request that adds, removes or rewires a service, a module, a data store or an external system, and never to repeat what `list_architecture_proposals` shows as waiting or refused. It is rendered only when the built-in Coreloom UML tool is attached and the project input says `architectureAgents: true`; any other input renders the same bytes as before. The built-in tool's key description says `write` lets the agent send proposals, its instructions name proposing, and the MCP recommendation names both tools.
