---
"@coreloom-uml/cli": minor
"@coreloom-uml/api": minor
"@coreloom-uml/web": minor
---

`coreloom-uml login` connects through the browser: it shows a code and opens the app's `/cli/login` page, where the owner checks the code and approves (reading, and writing when ticked), and the CLI gets a new key by itself. `--with-token` still takes a key pasted by hand, as does an instance without browser login.
