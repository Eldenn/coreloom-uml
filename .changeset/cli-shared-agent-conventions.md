---
"@coreloom-uml/cli": minor
---

`pull`, `status` and `check` follow the project named in `.coreloom-uml.json`, whichever agent conventions it follows. When several projects share the same conventions, `init` lists each one and `pull --config` asks which project the repository is. Upgrade the CLI before sharing conventions: an older one only knows the conventions, so once its project leaves them it writes the files of the one project left.
