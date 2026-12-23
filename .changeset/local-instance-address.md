---
"@coreloom-uml/api": patch
"@coreloom-uml/web": patch
---

An instance on your own machine needs less setup for the GitHub CLI: in development, `API_URL` defaults to `http://localhost:<PORT>`, and the tool's card warns when the API only listens on localhost, where the development container may not reach it.
