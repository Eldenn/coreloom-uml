---
'@coreloom-uml/cli': minor
'@coreloom-uml/api': patch
---

The CLI starts the MCP servers attached to agent conventions: `coreloom-uml mcp run <slug>`, which every coding tool's settings call for a server that needs values, reads the server and its values from the instance each time it starts (with a key holding the `secrets` ability alone, stored by `config set-key --secrets` for one API only), then starts the local server with the values in its own environment, or bridges standard input and output to the remote one over Streamable HTTP, adding the headers. Nothing is written on disk. `status` lists what each tool lacks, names only, and `status --env-example` adds the variables the attached APIs read to `.env.example`. A generation now answers its `agentConfigId`, so that a manifest pulled by project names the conventions themselves.

The "Tool values" recommendation now names `config set-key --secrets`; `CATALOG_VERSION` is 0.21.1.
