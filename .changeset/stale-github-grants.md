---
"@coreloom-uml/api": patch
---

Creating a GitHub App in the settings now forgets the repositories every user read through the former one, and the projects following them. They named an installation of the former App, for which GitHub refuses the new one a token, so every clone of these repositories failed, public ones included. Users connect GitHub again afterwards.

On an instance already affected, each user disconnects GitHub on the "From GitHub" card of a project's code maps (not under Settings, which only holds the agents' connection), then connects it again if they need to.
