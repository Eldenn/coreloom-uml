---
'@coreloom-uml/api': minor
'@coreloom-uml/web': patch
---

The generated GitHub Actions workflow now fixes where it sends the `CORELOOM_UML_API_KEY` secret: to the address of your instance (`API_URL`), or to the `CORELOOM_UML_API_URL` repository variable when that address is not a public https one. Before, it used the address in the committed `.coreloom-uml.json`, so a pull request from a branch of the repository could have the key sent elsewhere. It also installs the CLI outside the checkout, in a step without the key. If you use this workflow, generate your agent conventions again, run `coreloom-uml pull` and commit the result. The `check` command the app shows for your CI now names your instance too, for the same reason: update it if you copied it.
