---
"@coreloom-uml/api": patch
---

The catalog renders the tools attached to agent conventions: MCP servers and HTTP APIs. Each
coding tool gets its project MCP file (`.mcp.json` for Claude Code and GitHub Copilot,
`.cursor/mcp.json`, Codex's `.codex/config.toml`, Gemini CLI's `.gemini/settings.json`), AGENTS.md
gets a Tools section, and the development container lets the tools' hosts through. A server that
needs a token is declared as `coreloom-uml mcp run <tool>`, so no file ever holds a value; the
built-in Coreloom UML server can be attached like any other. Nothing attaches a tool yet;
`CATALOG_VERSION` is 0.21.0.
