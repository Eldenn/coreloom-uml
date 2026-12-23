---
"@coreloom-uml/api": patch
---

The repositories a user reads through the GitHub App, and the GitHub authorization they gave their agents, now say which App they were obtained through. When the App changes, through the environment variables included, those of the former one are no longer used with the new one's credentials, which GitHub refused: public repositories are read without a token again, and the user is shown as not connected and connects GitHub again. Connecting the same GitHub account through another App deletes the keys made for agents under the former one: run `coreloom-uml login --github` again. Rows written before this version name no App and are used as before, so nobody is disconnected by the update.

Creating a GitHub App in the settings now also deletes the agents' authorizations given to a former one, and their keys. The server can no longer revoke these on GitHub: their owners remove the former App there, under their authorized GitHub Apps.
