---
"@coreloom-uml/api": minor
"@coreloom-uml/web": minor
"@coreloom-uml/cli": minor
---

`coreloom-uml pull` signs the development container in to GitHub. When the pulled files hold a container with the GitHub CLI, it opens the approval page once for the project on your machine, then every 90 days, and `gh` and `git push` work as soon as the container opens, a new one included. It needs Docker and a terminal; `coreloom-uml login --github` in the container still works.

Upgrade the CLI and generate your agent conventions again. The key is now kept in a Docker volume shared by the containers of a project on the machine, and opens the one repository you choose, so a container signed in before signs in once more after it is rebuilt.
