---
'@coreloom-uml/cli': minor
'@coreloom-uml/api': minor
'@coreloom-uml/web': patch
---

The CLI now keeps its manifest in `.coreloom/uml.json`, a folder shared with the other Coreloom commands, instead of `.coreloom-uml.json`. It still reads the old file, and `coreloom-uml pull` moves it. To move yours, upgrade the CLI, generate your agent conventions again, run `coreloom-uml pull` and commit the result: until then, `pull` leaves the file where the CLI installed by your workflow or your development container looks for it. Once it has moved, everyone who works in the repository needs this version of the CLI.
