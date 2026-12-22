---
"@coreloom-uml/api": minor
"@coreloom-uml/web": minor
"@coreloom-uml/cli": minor
---

Coding agents can work on GitHub in their owner's name. Attach the GitHub CLI to agent conventions, and the generated development container installs `gh` and signs it and Git in through Coreloom UML, without `gh auth login`: agents write issues, push branches and open pull requests. Connect GitHub under Settings, GitHub for your agents, then run `coreloom-uml login --github` in the container and approve one repository. An agent gets tokens for that repository only, for 8 hours at most, and Disconnect ends the authorization.

Off by default: turn on the `agent-github` and `agent-tools` flags. First set `API_URL` on the API and, in production, `AGENT_SECRETS_ENCRYPTION_KEYS`, which encrypts the GitHub authorization. A GitHub App created before keeps its read-only rights: give it the new ones in its settings on GitHub, then accept them on each installation.

The CLI gains `login --github`, `github run` and `github credential`, the last two called by the container, and `logout` forgets the GitHub key too.
