---
"@coreloom-uml/api": minor
---

Agent conventions can hold workflows, behind the `agent-workflows` flag (off by default): the steps coding agents follow for one kind of work, started from nine ready-made ones or drawn from nothing, at most ten per configuration. A half-drawn workflow is saved with what is missing; a finished one is generated as a skill that `coreloom-uml pull` installs, with a line in AGENTS.md saying when to follow it. Workflows are merged, exported and imported with the conventions they belong to.
