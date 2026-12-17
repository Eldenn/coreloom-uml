---
---

Two fixes of the files generated for Claude Code (catalog 0.28.1): the checks that run when Claude Code stops now wait until no subagent is working, instead of failing on files that are half written; and an agent that may change files and run the checks, but no other command, no longer has every edit refused in the default permission mode.
